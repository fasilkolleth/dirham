import { createContext, useContext, useEffect, useRef, useState } from 'react'
import {
  GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signOut, onAuthStateChanged
} from 'firebase/auth'
import toast from 'react-hot-toast'
import { auth } from '@/services/firebase'

const AuthContext = createContext(null)

const ALLOWED_EMAIL = import.meta.env.VITE_ALLOWED_EMAIL || null
const CALENDAR_TOKEN_KEY = 'gcal_token'
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events'
const REFRESH_MARGIN_MS = 5 * 60 * 1000 // silently refresh once < 5 min left

function saveCalendarToken(token) {
  // Google OAuth tokens last 1 hour — store with 55 min expiry to be safe
  const expiresAt = Date.now() + 55 * 60 * 1000
  localStorage.setItem(CALENDAR_TOKEN_KEY, JSON.stringify({ token, expiresAt }))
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
  if (!stored) return null
  if (Date.now() > stored.expiresAt) {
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

  // Handle redirect result from connectGoogleCalendar (redirect-based auth on PWA)
  useEffect(() => {
    getRedirectResult(auth).then(result => {
      if (result) {
        const credential = GoogleAuthProvider.credentialFromResult(result)
        if (credential?.accessToken) {
          saveCalendarToken(credential.accessToken)
          setCalendarToken(credential.accessToken)
          toast.success('Google Calendar connected!', { duration: 3000 })
        }
      }
    }).catch(err => {
      toast.error(`Calendar auth failed: ${err.message || 'Unknown error'}`, { duration: 4000 })
    })
  }, [])

  // Re-request an access token with no user interaction, so a stale token
  // (e.g. after reopening the app post-deploy, once the 55 min window has
  // passed) doesn't force a manual Settings → Reconnect visit. If Google
  // denies the silent request (no active session, or scope never granted),
  // this quietly fails and the app just shows "disconnected" as before.
  const silentlyRefreshCalendarToken = async () => {
    if (refreshingRef.current) return
    refreshingRef.current = true
    try {
      const provider = new GoogleAuthProvider()
      provider.addScope(CALENDAR_SCOPE)
      provider.setCustomParameters({ prompt: 'none', login_hint: auth.currentUser?.email })
      const result = await signInWithPopup(auth, provider)
      const credential = GoogleAuthProvider.credentialFromResult(result)
      if (credential?.accessToken) {
        saveCalendarToken(credential.accessToken)
        setCalendarToken(credential.accessToken)
      }
    } catch {
      // expected when there's no silent session to piggyback on
    } finally {
      refreshingRef.current = false
    }
  }

  // Check on login and whenever the app comes back to the foreground —
  // matches the same visibilitychange pattern used for data refresh in App.jsx.
  useEffect(() => {
    if (!user) return

    const checkAndRefresh = () => {
      const stored = readStoredToken()
      const expiringSoon = !stored || stored.expiresAt - Date.now() < REFRESH_MARGIN_MS
      if (expiringSoon) silentlyRefreshCalendarToken()
    }

    checkAndRefresh()
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') checkAndRefresh()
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
  // authorised during the original sign-in. Uses redirect-based auth which is
  // more reliable on iOS PWAs (homescreen-installed apps).
  const connectGoogleCalendar = async () => {
    try {
      const provider = new GoogleAuthProvider()
      provider.addScope(CALENDAR_SCOPE)
      provider.setCustomParameters({ prompt: 'consent' })
      // On PWA/mobile, redirect is more reliable than popup
      await signInWithRedirect(auth, provider)
      // getRedirectResult is handled in the useEffect above, no return needed
      return true
    } catch (err) {
      toast.error(`Calendar connect failed: ${err.message || 'Unknown error'}`, { duration: 4000 })
      return false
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
