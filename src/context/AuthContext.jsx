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
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events'
const REFRESH_MARGIN_MS = 5 * 60 * 1000 // silently refresh once < 5 min left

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
        addLog('[Calendar] No token stored, skipping refresh')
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
  // authorised during the original sign-in.
  const connectGoogleCalendar = async () => {
    connectingRef.current = true
    try {
      addLog('[Calendar] Connect button clicked, opening popup...')
      const provider = new GoogleAuthProvider()
      provider.addScope(CALENDAR_SCOPE)
      provider.addScope('https://www.googleapis.com/auth/userinfo.email')
      provider.setCustomParameters({
        prompt: 'consent',
        access_type: 'offline', // Request refresh token
      })
      const result = await signInWithPopup(auth, provider)
      addLog(`[Calendar] Popup returned, got credential`)
      const credential = GoogleAuthProvider.credentialFromResult(result)
      addLog(`[Calendar] Credential extracted. Has accessToken: ${!!credential?.accessToken}`)
      if (credential?.accessToken) {
        addLog(`[Calendar] accessToken received, attempting to save...`)
        saveCalendarToken(credential.accessToken)
        setCalendarToken(credential.accessToken)

        // Save to Firestore for backend refresh token flow
        if (user) {
          try {
            const { db } = await import('@/services/firebase')
            await db.collection('user_calendar').doc(user.uid).set({
              accessToken: credential.accessToken,
              accessTokenExpiresAt: Date.now() + 55 * 60 * 1000,
              refreshToken: result.credential.refreshToken || null,
              email: user.email,
              connectedAt: new Date(),
            }, { merge: true })
            addLog(`[Calendar] Refresh token saved to Firestore`)
          } catch (err) {
            addLog(`[Calendar] Warning: Could not save refresh token - ${err.message}`)
          }
        }

        addLog(`[Calendar] State updated, connect complete`)
        return true
      }
      addLog(`[Calendar] No accessToken in credential!`)
      return false
    } catch (err) {
      const msg = err.message || err.code || 'Unknown error'
      addLog(`[Calendar] Connect failed: ${msg}`)
      console.error('Calendar popup error:', msg, err)
      toast.error(`Calendar connect failed: ${msg}`, { duration: 5000 })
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
      calendarToken, connectGoogleCalendar,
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
