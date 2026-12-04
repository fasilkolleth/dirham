import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https'
import { onSchedule } from 'firebase-functions/v2/scheduler'
import admin from 'firebase-admin'
import https from 'node:https'
import crypto from 'node:crypto'
import { parseCardSms, resolveCardAmount, parseCardNotice, cardNoticeUpdate } from './smsParser.js'
import { parseBankSms, maskMatches, findPendingMatch } from './bankSmsParser.js'
import { handleMcpHttp, approveAuthRequest, todayDubai } from './mcp.js'
import { findRule, addSmsToBudget, monthFromTemplate, matchPropertyItem } from './smsMatch.js'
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

  const txRef = db.collection('bank_transactions').doc(id)
  const isNew = !(await txRef.get()).exists // a re-sent SMS must not be filed twice
  await txRef.set({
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

  // Money the app didn't already expect: a remembered rule files it straight
  // into the budget (otherwise it waits in the app's Review list).
  // Rent cheques / maintenance fees first (exact amounts), then budget rules.
  const settled = isNew && !match ? await settlePropertyItem(db, txRef, parsed, accountDoc) : null
  const filed = isNew && !match && !settled ? await applySmsRule(db, txRef, parsed, accountDoc) : null

  return { matched: true, accountId: accountDoc.id, confirmed: !!match, settled, filed }
}

const budgetRef = (db, month, currency) => db.collection('budgets').doc(currency === 'INR' ? `${month}__INR` : month)

// Starts a month from the template if it has no budget yet. Never touches a
// month that already exists, even an emptied one.
async function ensureMonth(db, month, currency) {
  const tmplId = currency === 'INR' ? 'budget_template__INR' : 'budget_template'
  const template = (await db.collection('config').doc(tmplId).get()).data()?.items || []
  if (!template.length) return false
  const ref = budgetRef(db, month, currency)
  return db.runTransaction(async (t) => {
    if ((await t.get(ref)).exists) return false
    t.set(ref, { items: monthFromTemplate(template, () => crypto.randomUUID()), month, createdAt: new Date().toISOString(), autoStarted: true })
    return true
  })
}

const day10 = (v) => (typeof v?.toDate === 'function' ? v.toDate().toISOString() : String(v || '')).slice(0, 10)
const sameCur = (a, b) => (String(a || '').toUpperCase() === 'INR') === (String(b || '').toUpperCase() === 'INR')

// Pending rent cheques (owned: money in; rented: money out) and maintenance
// fees (owned: money out) in this account's currency — see matchPropertyItem.
async function pendingPropertyItems(db, currency) {
  const items = []
  for (const coll of ['property_owned', 'property_rented']) {
    const owned = coll === 'property_owned'
    for (const p of (await db.collection(coll).get()).docs) {
      const d = p.data()
      if (!sameCur(d.currency, currency)) continue
      const name = [d.buildingName, d.roomNumber].filter(Boolean).join(' ') || 'property'
      for (const c of (await p.ref.collection('cheques').get()).docs) {
        const q = c.data()
        if (q.status === 'cleared' || q.status === 'bounced') continue
        const due = day10(q.dueDate)
        items.push({
          kind: 'cheque', path: c.ref.path, propId: p.id, amount: Number(q.amount) || 0, due, chequeNumber: q.chequeNumber || '',
          direction: owned ? 'credit' : 'debit',
          label: owned ? `Rent cheque from ${d.tenantName || name}` : `Rent cheque to ${d.landlordName || name}`,
        })
      }
      if (!owned) continue
      for (const f of (await p.ref.collection('maintenance_fees').get()).docs) {
        const x = f.data()
        if (x.status === 'paid') continue
        const q = Number(String(x.quarter || 'Q1').slice(1)) || 1
        items.push({
          kind: 'fee', path: f.ref.path, propId: p.id, amount: Number(x.amount) || 0, direction: 'debit',
          due: `${x.year}-${String(q * 3 - 2).padStart(2, '0')}-01`, label: `${name} ${x.quarter || 'Q1'} ${x.year} maintenance`,
        })
      }
    }
  }
  return items
}

// Marks the matching cheque cleared / fee paid. Never posts to a balance:
// this SMS is the bank movement. prev is kept for the app's Undo.
async function settlePropertyItem(db, txRef, parsed, accountDoc) {
  const hit = matchPropertyItem(await pendingPropertyItems(db, accountDoc.data().currency), parsed)
  if (!hit) return null
  const ref = db.doc(hit.path)
  const cur0 = (await ref.get()).data() || {}
  const fee = hit.kind === 'fee'
  const prev = fee ? { status: cur0.status || 'pending', datePaid: cur0.datePaid || '' } : { status: cur0.status || 'pending' }
  await ref.update(fee ? { status: 'paid', datePaid: parsed.date, settledBySms: txRef.id } : { status: 'cleared', settledBySms: txRef.id })
  await txRef.update({ dismissed: true, autoApplied: { path: hit.path, kind: hit.kind, category: hit.label, amount: 0, prev } })
  return { kind: hit.kind, label: hit.label }
}

async function applySmsRule(db, txRef, parsed, accountDoc) {
  const rules = (await db.collection('config').doc('sms_rules').get()).data()?.rules || []
  const rule = findRule(rules, parsed)
  if (!rule) return null
  const currency = String(accountDoc.data().currency).toUpperCase() === 'INR' ? 'INR' : 'AED'
  const month = parsed.date.slice(0, 7)
  await ensureMonth(db, month, currency)
  const ref = budgetRef(db, month, currency)
  const item = await db.runTransaction(async (t) => {
    const items = (await t.get(ref)).data()?.items || []
    const r = addSmsToBudget(items, { category: rule.category, type: rule.type, amount: parsed.amount, newId: crypto.randomUUID() })
    t.set(ref, { items: r.items }, { merge: true })
    return r.item
  })
  await txRef.update({ dismissed: true, autoApplied: { docId: ref.id, itemId: item.id, category: item.category, amount: parsed.amount, ruleId: rule.id } })
  return item.category
}

// Every night just after midnight (Dubai): the new month's budget starts
// itself from the template, so nobody has to tap "Load from Template".
export const startBudgetMonth = onSchedule({ schedule: '5 0 * * *', timeZone: 'Asia/Dubai' }, async () => {
  const db = admin.firestore()
  const month = todayDubai().slice(0, 7)
  for (const c of ['AED', 'INR']) {
    if (await ensureMonth(db, month, c)) console.log(`startBudgetMonth: started ${month} ${c}`)
  }
})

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

  // A bill or "limit after payment" notice updates the card, no transaction.
  const notice = !parsed && !bank ? parseCardNotice(text) : null
  if (notice) {
    const cardDoc = (await db.collection('credit_cards').where('last4', '==', notice.last4).limit(1).get()).docs[0]
    if (cardDoc) {
      await cardDoc.ref.update(cardNoticeUpdate(notice, cardDoc.data()))
      res.status(200).json({ ok: true, notice: notice.kind, cardId: cardDoc.id })
      return
    }
  }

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
    throw new HttpsError('permission-denied', 'Only the app owner can connect an AI app')
  }
  return approveAuthRequest(String(data?.req || ''))
})
