import { useState } from 'react'
import { httpsCallable } from 'firebase/functions'
import { functions } from '@/services/firebase'
import { useAuth } from '@/context/AuthContext'
import { Button } from '@/components/ui/Button'
import { LogoMark } from '@/components/shared/LogoMark'

// Consent screen for the Claude / ChatGPT connector's OAuth flow: /mcp/authorize
// (functions/mcp.js) redirects here with ?req=, and Allow hands the one-time
// code back to the app that asked. Not a ProtectedRoute on purpose — a login redirect
// would drop ?req, so signing in happens in place.
export default function ConnectClaudePage() {
  const { user, signInWithGoogle, error: authError } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const req = new URLSearchParams(window.location.search).get('req')

  const allow = async () => {
    setBusy(true)
    setError('')
    try {
      const { data } = await httpsCallable(functions, 'approveClaudeConnect')({ req })
      window.location.href = data.redirect
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <div className="min-h-dvh flex items-center justify-center px-4 bg-[var(--bg)]">
      <div className="w-full max-w-sm flex flex-col items-center gap-6 text-center">
        <LogoMark size={64} />
        <div>
          <h1 className="text-xl font-bold text-[var(--text-1)]">Connect an AI app to Nest</h1>
          <p className="text-sm text-[var(--text-2)] mt-2 leading-relaxed">
            Claude or ChatGPT will be able to read your finances and add lending, borrowing, expenses and income for you.
            Only allow this if you just clicked <b>Connect</b> in your own Claude or ChatGPT.
          </p>
        </div>

        {(error || authError) && <p className="text-sm text-[var(--danger)]">{error || authError}</p>}

        {!req ? (
          <p className="text-sm text-[var(--text-2)]">Start from Claude or ChatGPT: add the Nest connector there, then connect.</p>
        ) : user ? (
          <Button className="w-full" onClick={allow} disabled={busy}>{busy ? 'Connecting…' : 'Allow'}</Button>
        ) : (
          <Button className="w-full" onClick={signInWithGoogle}>Sign in with Google</Button>
        )}
      </div>
    </div>
  )
}
