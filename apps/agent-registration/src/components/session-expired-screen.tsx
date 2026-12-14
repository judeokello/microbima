'use client'

import { Button } from '@/components/ui/button'
import { clearPortalSessionExpiredFlag } from '@/components/session-idle-guard'

export function SessionExpiredScreen() {
  const goToLogin = () => {
    clearPortalSessionExpiredFlag()
    window.location.assign('/auth/login?reason=session_expired')
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="max-w-md w-full rounded-lg border bg-card p-6 shadow-sm text-center space-y-4">
        <h1 className="text-xl font-semibold">Session expired</h1>
        <p className="text-sm text-muted-foreground">
          Your session ended due to inactivity. Sign in again to continue.
        </p>
        <Button type="button" onClick={goToLogin} className="w-full sm:w-auto">
          Sign in again
        </Button>
      </div>
    </div>
  )
}
