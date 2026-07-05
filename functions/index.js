const functions = require('firebase-functions')
const admin = require('firebase-admin')
const https = require('https')

admin.initializeApp()

function getOAuthCredentials() {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new functions.https.HttpsError(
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
exports.exchangeCalendarCode = functions.https.onCall(async (data, context) => {
  console.log('exchangeCalendarCode invoked', {
    hasAuth: !!context.auth,
    hasCode: !!data?.code,
    redirectUri: data?.redirectUri,
    hasClientId: !!process.env.GOOGLE_CLIENT_ID,
    hasClientSecret: !!process.env.GOOGLE_CLIENT_SECRET,
  })

  try {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Must be logged in')
    }
    const { code, redirectUri } = data
    if (!code || !redirectUri) {
      throw new functions.https.HttpsError('invalid-argument', 'Missing code or redirectUri')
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

    await admin.firestore().collection('user_calendar').doc(context.auth.uid).set({
      refreshToken: tokens.refresh_token,
      email: context.auth.token.email || null,
      connectedAt: new Date(),
    }, { merge: true })

    console.log('exchangeCalendarCode succeeded')
    return { accessToken: tokens.access_token }
  } catch (err) {
    console.error('exchangeCalendarCode error:', err instanceof Error ? err.message : err)
    if (err instanceof functions.https.HttpsError) throw err
    throw new functions.https.HttpsError('internal', err.message || 'Failed to exchange authorization code')
  }
})

// Exchange a stored refresh token for a new access token — called by the
// client when the current access token is about to expire.
exports.refreshCalendarToken = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Must be logged in')
  }

  const userId = context.auth.uid
  const db = admin.firestore()

  try {
    const userCalendarDoc = await db.collection('user_calendar').doc(userId).get()
    const refreshToken = userCalendarDoc.data()?.refreshToken
    if (!refreshToken) {
      throw new functions.https.HttpsError('not-found', 'No calendar token stored. Connect to Google Calendar first.')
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
    console.error('Error refreshing calendar token:', err)

    if (err instanceof functions.https.HttpsError) throw err

    if (err.message?.includes('invalid_grant')) {
      await db.collection('user_calendar').doc(userId).delete()
      throw new functions.https.HttpsError('failed-precondition', 'Calendar connection expired. Please reconnect in Settings.')
    }

    throw new functions.https.HttpsError('internal', err.message || 'Failed to refresh token')
  }
})
