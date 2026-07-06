import { createContext, useContext, useEffect, useRef, useState } from 'react'
import {
  GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged
} from 'firebase/auth'
import { httpsCallable } from 'firebase/functions'
import toast from 'react-hot-toast'
import { auth } from '@/services/firebase'
import { functions } from '@/services/firebase'

const AuthContext = createContext(null)

// Simple log capture for debugging calendar issues
export const calendarDebugLogs = []
function addLog(msg) {
  const timestamp = new Date().toLocaleTimeString()
  const entry = `[${timestamp}] ${msg}`
  calendarDebugLogs.push(entry)
  if (calendarDebugLogs.length > 50) calendarDebugLogs.shift() // keep last 50 logs
  console.log(entry)
}

const ALLOWED_EMAIL = import.meta.env.VITE_ALLOWED_EMAIL || null
const CALENDAR_TOKEN_KEY = 'gcal_token'
const CALENDAR_STATE_KEY = 'gcal_oauth_state'
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events'
const REFRESH_MARGIN_MS = 5 * 60 * 1000 // silently refresh once < 5 min left

// Google Web Client ID, from the same OAuth client Firebase Auth uses
// (Google Cloud Console -> APIs & Services -> Credentials). Public value,
// safe to expose client-side — pairs with a secret that stays server-side.
const CALENDAR_CLIENT_ID = import.meta.env.VITE_GOOGLE_CALENDAR_CLIENT_ID
export const CALENDAR_REDIRECT_URI = `${window.location.origin}/oauth/calendar-callback`

function saveCalendarToken(token) {
  // Google OAuth tokens last 1 hour — store with 55 min expiry to be safe
  const expiresAt = Date.now() + 55 * 60 * 1000
  try {
    if (!token) {
      addLog('[Calendar] Attempted to save but token is null/undefined!')
      return
    }
    localStorage.setItem(CALENDAR_TOKEN_KEY, JSON.stringify({ token, expiresAt }))
    const saved = localStorage.getItem(CALENDAR_TOKEN_KEY)
    addLog(`[Calendar] Token saved to localStorage. Verified: ${saved ? 'yes' : 'NO - FAILED'}`)
  } catch (err) {
    addLog(`[Calendar] ERROR saving to localStorage: ${err.message}`)
  }
}

function readStoredToken() {
  try {
    return JSON.parse(localStorage.getItem(CALENDAR_TOKEN_KEY) || 'null')
  } catch {
    return null
  }
}

function loadCalendarToken() {
  const stored = readStoredToken()
  if (!stored) {
    addLog('[Calendar] No stored token found')
    return null
  }
  const timeLeft = stored.expiresAt - Date.now()
  const isExpired = timeLeft <= 0
  addLog(`[Calendar] Stored token found. Time left: ${Math.round(timeLeft / 1000)}s (${Math.round(timeLeft / 60000)}m). Expired: ${isExpired}`)
  if (isExpired) {
    addLog('[Calendar] Token expired, removing from storage')
    localStorage.removeItem(CALENDAR_TOKEN_KEY)
    return null
  }
  return stored.token
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [calendarToken, setCalendarToken] = useState(() => loadCalendarToken())
  const refreshingRef = useRef(false)
  const connectingRef = useRef(false) // prevent refresh during popup flow

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      if (firebaseUser && ALLOWED_EMAIL && firebaseUser.email !== ALLOWED_EMAIL) {
        signOut(auth)
        setUser(null)
        setError('Unauthorized email. This app is for personal use only.')
      } else {
        setUser(firebaseUser)
        setError(null)
      }
      setLoading(false)
    })
    return unsub
  }, [])


  // Call Cloud Function to refresh the access token using stored refresh token
  const silentlyRefreshCalendarToken = async () => {
    if (refreshingRef.current) return

    addLog('[Calendar] Attempting token refresh via Cloud Function...')
    refreshingRef.current = true
    try {
      const refreshCalendarToken = httpsCallable(functions, 'refreshCalendarToken')
      const response = await refreshCalendarToken()

      if (response.data?.accessToken) {
        addLog('[Calendar] Token refreshed successfully')
        saveCalendarToken(response.data.accessToken)
        setCalendarToken(response.data.accessToken)
      }
    } catch (err) {
      addLog(`[Calendar] Refresh failed: ${err.message}`)
      // If it's a "not-found" error, the user needs to reconnect
      if (err.message?.includes('No calendar token stored') || err.message?.includes('Calendar connection expired')) {
        setCalendarToken(null)
        toast.error('Calendar connection expired. Please reconnect in Settings.', { duration: 5000 })
      }
    } finally {
      refreshingRef.current = false
    }
  }

  // Check on login and whenever the app comes back to the foreground —
  // matches the same visibilitychange pattern used for data refresh in App.jsx.
  useEffect(() => {
    if (!user) return

    const checkAndRefresh = () => {
      if (connectingRef.current) {
        addLog('[Calendar] Connect in progress, skipping refresh check')
        return
      }
      const stored = readStoredToken()
      if (!stored) {
        // No local access token (expired and cleared, or a fresh page load) —
        // this is the normal case after reopening the app an hour+ later.
        // Try the Cloud Function refresh; it uses the server-side refresh
        // token in Firestore, not localStorage, so it still works here.
        addLog('[Calendar] No local token, attempting refresh via stored refresh token')
        silentlyRefreshCalendarToken()
        return
      }
      const timeLeft = stored.expiresAt - Date.now()
      const expiringSoon = timeLeft < REFRESH_MARGIN_MS
      if (expiringSoon) {
        addLog(`[Calendar] Token expiring soon (${Math.round(timeLeft / 60000)}m left), attempting refresh`)
        silentlyRefreshCalendarToken()
      } else {
        addLog(`[Calendar] Token still valid (${Math.round(timeLeft / 60000)}m left)`)
      }
    }

    checkAndRefresh()
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        addLog('[Calendar] App came to foreground, checking token')
        checkAndRefresh()
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [user])

  const signInWithGoogle = async () => {
    setError(null)
    try {
      const provider = new GoogleAuthProvider()
      provider.addScope(CALENDAR_SCOPE)
      const result = await signInWithPopup(auth, provider)
      const credential = GoogleAuthProvider.credentialFromResult(result)
      if (credential?.accessToken) {
        saveCalendarToken(credential.accessToken)
        setCalendarToken(credential.accessToken)
      }
    } catch (err) {
      setError(err.message)
    }
  }

  // Called from Settings when the token has expired or Calendar was not
  // authorised during the original sign-in. Bypasses the Firebase Auth SDK
  // entirely — a raw Google OAuth "authorization code" redirect is the only
  // flow that actually returns a refresh token; signInWithPopup/Redirect via
  // firebase/auth never exposes one to client code. Google redirects back to
  // /oauth/calendar-callback, which calls handleCalendarCodeExchange below.
  const connectGoogleCalendar = () => {
    const state = Math.random().toString(36).slice(2) + Date.now().toString(36)
    sessionStorage.setItem(CALENDAR_STATE_KEY, state)

    const params = new URLSearchParams({
      client_id: CALENDAR_CLIENT_ID,
      redirect_uri: CALENDAR_REDIRECT_URI,
      response_type: 'code',
      scope: CALENDAR_SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      login_hint: auth.currentUser?.email || '',
      state,
    })
    addLog('[Calendar] Redirecting to Google OAuth consent screen...')
    window.location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params}`
  }

  // Called by CalendarCallbackPage once Google redirects back with ?code=.
  // Verifies the CSRF state, then hands the code to the Cloud Function that
  // exchanges it server-side for an access token + refresh token.
  const handleCalendarCodeExchange = async (code, returnedState) => {
    const expectedState = sessionStorage.getItem(CALENDAR_STATE_KEY)
    sessionStorage.removeItem(CALENDAR_STATE_KEY)
    if (!returnedState || returnedState !== expectedState) {
      addLog('[Calendar] OAuth state mismatch, rejecting callback')
      return false
    }

    connectingRef.current = true
    try {
      addLog('[Calendar] Exchanging authorization code...')
      const exchangeCalendarCode = httpsCallable(functions, 'exchangeCalendarCode')
      const response = await exchangeCalendarCode({ code, redirectUri: CALENDAR_REDIRECT_URI })
      if (response.data?.accessToken) {
        addLog('[Calendar] Code exchange succeeded, calendar connected')
        saveCalendarToken(response.data.accessToken)
        setCalendarToken(response.data.accessToken)
        return true
      }
      addLog('[Calendar] Code exchange returned no accessToken')
      return false
    } catch (err) {
      const msg = err.message || 'Unknown error'
      addLog(`[Calendar] Code exchange failed: ${msg}`)
      return false
    } finally {
      connectingRef.current = false
    }
  }

  const logout = () => {
    localStorage.removeItem(CALENDAR_TOKEN_KEY)
    setCalendarToken(null)
    signOut(auth)
  }

  return (
    <AuthContext.Provider value={{
      user, loading, error,
      signInWithGoogle, logout,
      calendarToken, connectGoogleCalendar, handleCalendarCodeExchange,
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
