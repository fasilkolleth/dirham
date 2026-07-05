import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useAuth } from '@/context/AuthContext'
import { PageLoader } from '@/components/shared/LoadingSpinner'

// Landing point for the manual Google OAuth redirect kicked off by
// connectGoogleCalendar() in AuthContext.jsx. Google appends ?code= (or
// ?error=) to this URL; we hand the code off for server-side exchange and
// bounce back to Settings.
export default function CalendarCallbackPage() {
  const navigate = useNavigate()
  const { handleCalendarCodeExchange } = useAuth()
  const ranRef = useRef(false)

  useEffect(() => {
    if (ranRef.current) return
    ranRef.current = true

    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    const error = params.get('error')
    const state = params.get('state')

    if (error) {
      toast.error(error === 'access_denied' ? 'Calendar connection cancelled' : `Calendar connect failed: ${error}`)
      navigate('/settings', { replace: true })
      return
    }
    if (!code) {
      navigate('/settings', { replace: true })
      return
    }

    handleCalendarCodeExchange(code, state).then(ok => {
      toast[ok ? 'success' : 'error'](ok ? 'Google Calendar connected!' : 'Could not connect Google Calendar.')
      navigate('/settings', { replace: true })
    })
  }, [handleCalendarCodeExchange, navigate])

  return <PageLoader />
}
