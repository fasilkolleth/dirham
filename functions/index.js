const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https')
const admin = require('firebase-admin')
const https = require('https')
const crypto = require('crypto')
const { parseCardSms } = require('./smsParser')
const { parseBankSms, maskMatches, findPendingMatch } = require('./bankSmsParser')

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
exports.exchangeCalendarCode = onCall(async (request) => {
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
exports.refreshCalendarToken = onCall(async (request) => {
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
// Shortcut can't sign in), so a shared secret header stands in for it.
exports.cardSmsWebhook = onRequest(async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).send('Method not allowed')
    return
  }
  if (req.get('x-webhook-secret') !== process.env.CARD_SMS_WEBHOOK_SECRET) {
    res.status(401).send('Unauthorized')
    return
  }

  const text = req.body?.text
  if (!text) {
    res.status(400).send('Missing "text" in body')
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
    if (!bank) console.log('cardSmsWebhook: unrecognized message format')
    res.status(200).json(bank ? { ok: true, bank: bankResult } : { ok: false, reason: 'unrecognized format' })
    return
  }

  const cardsSnap = await db.collection('credit_cards').where('last4', '==', parsed.last4).limit(1).get()
  const cardDoc = cardsSnap.docs[0]

  let amount = parsed.amount
  if (amount == null) {
    // Foreign-currency ENBD spend: the SMS never states the AED amount (the
    // bank's forex markup varies per transaction), so derive the exact figure
    // from how much the available credit limit actually dropped.
    if (cardDoc) {
      const prevAvailable = Number(cardDoc.data().availableBalance) || 0
      amount = Math.max(prevAvailable - parsed.availableBalance, 0)
    } else {
      // ponytail: no card on file to diff against yet — rough peg-rate estimate;
      // re-add the card and this transaction resolves accurately on the next one.
      amount = parsed.originalAmount * 3.6725
    }
  }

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
