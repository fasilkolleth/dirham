const functions = require('firebase-functions')
const admin = require('firebase-admin')
const https = require('https')

admin.initializeApp()

// Exchange a stored refresh token for a new access token
// Called by the client when the access token is about to expire
exports.refreshCalendarToken = functions.https.onCall(async (data, context) => {
  // Require authentication
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Must be logged in')
  }

  const userId = context.auth.uid
  const db = admin.firestore()

  try {
    // Get the stored refresh token from Firestore
    const userCalendarDoc = await db.collection('user_calendar').doc(userId).get()
    if (!userCalendarDoc.exists) {
      throw new functions.https.HttpsError('not-found', 'No calendar token stored. Connect to Google Calendar first.')
    }

    const refreshToken = userCalendarDoc.data()?.refreshToken
    if (!refreshToken) {
      throw new functions.https.HttpsError('not-found', 'No refresh token found')
    }

    // Exchange refresh token for new access token via Google's token endpoint
    const newAccessToken = await getNewAccessToken(refreshToken)

    // Update the access token expiry in Firestore
    await db.collection('user_calendar').doc(userId).update({
      accessTokenExpiresAt: Date.now() + 55 * 60 * 1000, // 55 min from now
      lastRefresh: new Date(),
    })

    return { accessToken: newAccessToken }
  } catch (err) {
    console.error('Error refreshing calendar token:', err)

    // If refresh token is invalid/expired, user needs to reconnect
    if (err.message?.includes('invalid_grant')) {
      await db.collection('user_calendar').doc(userId).delete()
      throw new functions.https.HttpsError('failed-precondition', 'Calendar connection expired. Please reconnect in Settings.')
    }

    throw new functions.https.HttpsError('internal', err.message || 'Failed to refresh token')
  }
})

// Exchange refresh token for access token via Google OAuth
function getNewAccessToken(refreshToken) {
  return new Promise((resolve, reject) => {
    const clientId = process.env.GOOGLE_CLIENT_ID
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET

    if (!clientId || !clientSecret) {
      reject(new Error('Google OAuth credentials not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Firebase functions environment.'))
      return
    }

    const postData = JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    })

    const options = {
      hostname: 'oauth2.googleapis.com',
      path: '/token',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
      },
    }

    const req = https.request(options, (res) => {
      let data = ''
      res.on('data', (chunk) => { data += chunk })
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data)
          if (parsed.error) {
            reject(new Error(parsed.error_description || parsed.error))
          } else {
            resolve(parsed.access_token)
          }
        } catch (e) {
          reject(new Error('Failed to parse Google response'))
        }
      })
    })

    req.on('error', reject)
    req.write(postData)
    req.end()
  })
}
