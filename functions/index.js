import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https'
import admin from 'firebase-admin'
import https from 'node:https'
import crypto from 'node:crypto'
import { parseCardSms, resolveCardAmount } from './smsParser.js'
import { parseBankSms, maskMatches, findPendingMatch } from './bankSmsParser.js'
import { handleMcpHttp, approveAuthRequest } from './mcp.js'
import { handleDuesHttp } from './dues.js'

admin.initializeApp()

function getOAuthCredentials() {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new HttpsError(
      'failed-precondition',
      'Google OAuth credentials not configured on the server (functions/.env)'
    )
  }
  return { clientId, clientSecret }
}

// POSTs a form-encoded body to Google's OAuth token endpoint and returns the
// full parsed JSON response (access_token, refresh_token, expires_in, ...).
function postToGoogleTokenEndpoint(params) {
  return new Promise((resolve, reject) => {
    const postData = new URLSearchParams(params).toString()
    const req = https.request(
      {
        hostname: 'oauth2.googleapis.com',
        path: '/token',
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(postData),
        },
      },
      (res) => {
        let data = ''
        res.on('data', (chunk) => { data += chunk })
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data)
            if (parsed.error) reject(new Error(parsed.error_description || parsed.error))
            else resolve(parsed)
          } catch {
            reject(new Error('Failed to parse Google token response'))
          }
        })
      }
    )
    req.on('error', reject)
    req.write(postData)
    req.end()
  })
}

// Exchange the one-time authorization `code` (from the manual OAuth redirect
// in AuthContext.jsx) for an access token + refresh token. The refresh token
// is stored server-side — it's never sent to the client.
export const exchangeCalendarCode = onCall(async (request) => {
  const { auth, data } = request
  console.log('exchangeCalendarCode invoked', {
    hasAuth: !!auth,
    hasCode: !!data?.code,
    redirectUri: data?.redirectUri,
    hasClientId: !!process.env.GOOGLE_CLIENT_ID,
    hasClientSecret: !!process.env.GOOGLE_CLIENT_SECRET,
  })

  try {
    if (!auth) {
      throw new HttpsError('unauthenticated', 'Must be logged in')
    }
    const { code, redirectUri } = data
    if (!code || !redirectUri) {
      throw new HttpsError('invalid-argument', 'Missing code or redirectUri')
    }

    const { clientId, clientSecret } = getOAuthCredentials()

    const tokens = await postToGoogleTokenEndpoint({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    })

    if (!tokens.refresh_token) {
      throw new Error('Google did not return a refresh token. In your Google Account, remove this app\'s access under "Third-party access" and try connecting again.')
    }

    await admin.firestore().collection('user_calendar').doc(auth.uid).set({
      refreshToken: tokens.refresh_token,
      email: auth.token?.email || null,
      connectedAt: new Date(),
    }, { merge: true })

    console.log('exchangeCalendarCode succeeded')
    return { accessToken: tokens.access_token }
  } catch (err) {
    console.error('exchangeCalendarCode error:', err instanceof Error ? err.message : err)
    if (err instanceof HttpsError) throw err
    throw new HttpsError('internal', err.message || 'Failed to exchange authorization code')
  }
})

// Exchange a stored refresh token for a new access token — called by the
// client when the current access token is about to expire.
export const refreshCalendarToken = onCall(async (request) => {
  const { auth } = request
  if (!auth) {
    throw new HttpsError('unauthenticated', 'Must be logged in')
  }

  const userId = auth.uid
  const db = admin.firestore()

  try {
    const userCalendarDoc = await db.collection('user_calendar').doc(userId).get()
    const refreshToken = userCalendarDoc.data()?.refreshToken
    if (!refreshToken) {
      throw new HttpsError('not-found', 'No calendar token stored. Connect to Google Calendar first.')
    }

    const { clientId, clientSecret } = getOAuthCredentials()
    const tokens = await postToGoogleTokenEndpoint({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
    })

    return { accessToken: tokens.access_token }
  } catch (err) {
    console.error('Error refreshing calendar token:', err instanceof Error ? err.message : err)

    if (err instanceof HttpsError) throw err

    if (err.message?.includes('invalid_grant')) {
      await db.collection('user_calendar').doc(userId).delete()
      throw new HttpsError('failed-precondition', 'Calendar connection expired. Please reconnect in Settings.')
    }

    throw new HttpsError('internal', err.message || 'Failed to refresh token')
  }
})


// ── Bank account SMS ─────────────────────────────────────────────────────────
// The bank's stated "Available balance" is the truth; app postings (budget,
// cheques, lending) are only predictions until an SMS confirms them. So we SET
// the balance from the SMS rather than incrementing it — a double-posting can
// never accumulate, it gets overwritten.

async function handleBankSms(db, text, parsed) {
  // Same SMS forwarded twice → same id → idempotent overwrite.
  // ponytail: two identical balance-less transactions on one day would collapse
  // into one. Rare, and the next SMS carrying a balance corrects the total.
  const id = crypto.createHash('sha1').update(text).digest('hex')

  const accountsSnap = await db.collection('bank_accounts').get()
  const accountDoc = accountsSnap.docs.find((d) => maskMatches(parsed.mask, d.data().accountNumber))

  let match = null
  if (accountDoc) {
    const histSnap = await db.collection('bank_balance_history')
      .where('accountId', '==', accountDoc.id).get()
    match = findPendingMatch(histSnap.docs.map((d) => ({ id: d.id, ...d.data() })), parsed)
  }

  await db.collection('bank_transactions').doc(id).set({
    accountId: accountDoc?.id || null,
    mask: parsed.mask,
    direction: parsed.direction,
    amount: parsed.amount,
    description: parsed.description,
    chequeNumber: parsed.chequeNumber,
    date: parsed.date,
    balanceAfter: parsed.balanceAfter,
    matchedHistoryId: match?.row.id || null,
    matchConfidence: match?.confidence || null,
    rawText: text,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true })

  if (!accountDoc) return { matched: false, reason: 'no account matches mask' }

  if (match) {
    await db.collection('bank_balance_history').doc(match.row.id).update({
      confirmedAt: admin.firestore.FieldValue.serverTimestamp(),
      confirmedBySmsId: id,
    })
  }

  const signed = parsed.direction === 'credit' ? parsed.amount : -parsed.amount
  if (parsed.balanceAfter != null) {
    // Ignore a message older than the balance we already hold (retried Shortcut,
    // out-of-order delivery).
    const syncedAt = accountDoc.data().balanceSyncedAt
    if (!syncedAt || parsed.date >= syncedAt) {
      await accountDoc.ref.update({ balance: parsed.balanceAfter, balanceSyncedAt: parsed.date })
    }
  } else {
    // This bank didn't state a balance (ENBD online fund transfers don't) — the
    // money genuinely moved, so apply it and let the next SMS with a balance
    // overwrite any drift.
    await accountDoc.ref.update({ balance: admin.firestore.FieldValue.increment(signed) })
  }

  return { matched: true, accountId: accountDoc.id, confirmed: !!match }
}

// Webhook target for an iOS Shortcuts automation ("When I get a message
// containing FAB") that forwards the SMS text here. No Firebase Auth (a
// Pull the SMS text out of a request body in any of the shapes a sender might
// use: an already-parsed object ({text: "..."}), a raw/text body holding JSON,
// a urlencoded "text=..." pair, or just the bare message. Falls back to the
// x-sms-text header for senders that can't be trusted with a body at all.
// ponytail: tolerant on purpose — this is the one hop we don't control.
function extractSmsText(req) {
  const header = req.get('x-sms-text')
  if (header?.trim()) return header.trim()

  const body = req.body
  if (body && typeof body === 'object' && !Buffer.isBuffer(body) && typeof body.text === 'string') {
    if (body.text.trim()) return body.text.trim()
  }

  const raw = Buffer.isBuffer(body) ? body.toString('utf8')
    : typeof body === 'string' ? body
    : req.rawBody?.toString('utf8') || ''
  const s = raw.trim()
  if (!s) return null

  if (s.startsWith('{')) {
    try {
      const parsed = JSON.parse(s)
      if (typeof parsed?.text === 'string' && parsed.text.trim()) return parsed.text.trim()
    } catch { /* not JSON after all — fall through to the other shapes */ }
  }

  if (/^text=/.test(s)) {
    try {
      return decodeURIComponent(s.slice(5).replace(/\+/g, ' ')).trim() || null
    } catch {
      return s.slice(5).replace(/\+/g, ' ').trim() || null
    }
  }

  return s
}

// Shortcut can't sign in), so a shared secret header stands in for it.
export const cardSmsWebhook = onRequest(async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).send('Method not allowed')
    return
  }
  if (req.get('x-webhook-secret') !== process.env.CARD_SMS_WEBHOOK_SECRET) {
    res.status(401).send('Unauthorized')
    return
  }

  // Accept the SMS in whatever shape the sender managed to produce. iOS
  // Shortcuts has proven unreliable here: its JSON body mis-escapes multi-line
  // messages, and the request then dies in the platform's body parser BEFORE
  // this function runs (a 400 we can't see or log). So the Shortcut sends
  // Content-Type: text/plain, which the parser hands over verbatim without
  // ever failing, and we unwrap it ourselves.
  console.log('cardSmsWebhook received', {
    contentType: req.get('content-type') || null,
    bodyType: Buffer.isBuffer(req.body) ? 'buffer' : typeof req.body,
    length: req.rawBody?.length ?? null,
    preview: req.rawBody?.toString('utf8').slice(0, 300) ?? null,
  })

  const text = extractSmsText(req)
  if (!text) {
    res.status(400).send('Missing SMS text in body')
    return
  }

  const db = admin.firestore()
  const parsed = parseCardSms(text)

  // A card-bill-payment SMS ("AED 766 has been deducted from your account ...
  // towards payment of your Credit Card ending 7159") is BOTH a card payment
  // and a bank debit, so both parsers run on every message.
  const bank = parseBankSms(text)
  const bankResult = bank ? await handleBankSms(db, text, bank) : null

  if (!parsed) {
    if (!bank) {
      // Neither parser understood this one — don't let it just vanish into a
      // log line nobody reads. Save it so the app can flag it and offer a
      // manual fallback instead of a silently-missing transaction.
      console.log('cardSmsWebhook: unrecognized message format')
      await db.collection('unrecognized_sms').add({
        rawText: text,
        resolved: false,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      })
    }
    res.status(200).json(bank ? { ok: true, bank: bankResult } : { ok: false, reason: 'unrecognized format' })
    return
  }

  const cardsSnap = await db.collection('credit_cards').where('last4', '==', parsed.last4).limit(1).get()
  const cardDoc = cardsSnap.docs[0]

  const amount = resolveCardAmount(parsed, cardDoc?.data().availableBalance)

  await db.collection('credit_card_transactions').add({
    cardId: cardDoc?.id || null,
    last4: parsed.last4,
    bank: parsed.bank,
    type: parsed.type,
    amount,
    originalAmount: parsed.originalAmount,
    originalCurrency: parsed.originalCurrency,
    merchant: parsed.merchant,
    date: parsed.date,
    rawText: text,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  })

  if (cardDoc) {
    if (parsed.availableBalance != null) {
      await cardDoc.ref.update({ availableBalance: parsed.availableBalance })
    } else if (parsed.type === 'payment') {
      await cardDoc.ref.update({ availableBalance: admin.firestore.FieldValue.increment(amount) })
    }
  }

  res.status(200).json({ ok: true, matched: !!cardDoc, amount, bank: bankResult })
})


// ── Claude connector ─────────────────────────────────────────────────────────
// MCP server + its OAuth endpoints; reached through the Hosting rewrites in
// firebase.json (/mcp, /mcp/**, /.well-known/**). See mcp.js.
export const mcp = onRequest(handleMcpHttp)

// Upcoming dues for the iPhone Reminders Shortcut (see dues.js).
export const dues = onRequest(handleDuesHttp)

// The /connect-claude page calls this when the owner taps Allow. Only the
// ALLOWED_EMAIL account may approve; unset means nobody can (fail closed).
export const approveClaudeConnect = onCall(async ({ auth, data }) => {
  const allowed = process.env.ALLOWED_EMAIL
  if (!allowed || !auth?.token?.email_verified || auth.token.email !== allowed) {
    throw new HttpsError('permission-denied', 'Only the app owner can connect Claude')
  }
  return approveAuthRequest(String(data?.req || ''))
})
