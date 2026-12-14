'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { getSessionIdleConfig } from '@/lib/api'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

export const PORTAL_SESSION_EXPIRED_KEY = 'portal_session_expired'

/** Throttle auth.sessions keep-alive across remounts (avoid refresh storms). */
const KEEP_ALIVE_MS = 5 * 60 * 1000
let lastSessionKeepAliveAt = 0

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds)
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

function keepAuthSessionWarm() {
  const now = Date.now()
  if (now - lastSessionKeepAliveAt < KEEP_ALIVE_MS) {
    return
  }
  lastSessionKeepAliveAt = now
  void supabase.auth.refreshSession()
}

/**
 * Client-side idle timeout for Free-tier Supabase (no Auth inactivity_timeout).
 * Shows a blocking countdown modal when warningMinutes remain, then ends the session.
 * Does not auto-redirect: sets sessionStorage so layouts can show a Sign-in CTA.
 */
export function SessionIdleGuard({ enabled }: { enabled: boolean }) {
  const [warningOpen, setWarningOpen] = useState(false)
  const [remainingSeconds, setRemainingSeconds] = useState(0)

  const lastActivityRef = useRef(Date.now())
  const idleTimeoutMsRef = useRef(20 * 60 * 1000)
  const warningMsRef = useRef(10 * 60 * 1000)
  const warningVisibleRef = useRef(false)
  const expiredRef = useRef(false)

  const extendSession = useCallback(() => {
    lastActivityRef.current = Date.now()
    warningVisibleRef.current = false
    setWarningOpen(false)
    lastSessionKeepAliveAt = 0
    keepAuthSessionWarm()
  }, [])

  const expireSession = useCallback(async () => {
    if (expiredRef.current) return
    expiredRef.current = true
    warningVisibleRef.current = false
    setWarningOpen(false)
    try {
      sessionStorage.setItem(PORTAL_SESSION_EXPIRED_KEY, '1')
    } catch {
      // ignore storage failures (private mode edge cases)
    }
    // Layouts detect the flag when auth clears and show Sign-in again (no auto-redirect).
    await supabase.auth.signOut()
  }, [])

  useEffect(() => {
    if (!enabled) return

    let cancelled = false
    void getSessionIdleConfig().then((config) => {
      if (cancelled) return
      idleTimeoutMsRef.current = config.idleTimeoutMinutes * 60 * 1000
      warningMsRef.current = Math.min(
        config.warningMinutes * 60 * 1000,
        idleTimeoutMsRef.current,
      )
    })

    return () => {
      cancelled = true
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled) return

    expiredRef.current = false
    warningVisibleRef.current = false
    lastActivityRef.current = Date.now()

    // Throttled keep-alive only (never on every remount) — refreshes auth.sessions.refreshed_at
    // for the online indicator without causing TOKEN_REFRESHED remount loops.
    keepAuthSessionWarm()

    const onActivity = () => {
      if (warningVisibleRef.current || expiredRef.current) return
      lastActivityRef.current = Date.now()
    }

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'click',
    ]
    for (const event of events) {
      window.addEventListener(event, onActivity, { passive: true })
    }

    const tick = window.setInterval(() => {
      if (expiredRef.current) return

      const idleMs = Date.now() - lastActivityRef.current
      const remainingMs = idleTimeoutMsRef.current - idleMs

      if (remainingMs <= 0) {
        void expireSession()
        return
      }

      if (remainingMs <= warningMsRef.current) {
        warningVisibleRef.current = true
        setWarningOpen(true)
        setRemainingSeconds(Math.ceil(remainingMs / 1000))
      }
    }, 1000)

    const keepAlive = window.setInterval(() => {
      if (expiredRef.current || warningVisibleRef.current) return
      const idleMs = Date.now() - lastActivityRef.current
      if (idleMs >= idleTimeoutMsRef.current) return
      keepAuthSessionWarm()
    }, KEEP_ALIVE_MS)

    return () => {
      for (const event of events) {
        window.removeEventListener(event, onActivity)
      }
      window.clearInterval(tick)
      window.clearInterval(keepAlive)
    }
  }, [enabled, expireSession])

  if (!enabled) return null

  return (
    <>
      <Dialog
        open={warningOpen}
        onOpenChange={(open) => {
          // Block dismiss via overlay/escape — only Stay signed in extends.
          if (!open) return
        }}
      >
        <DialogContent
          className="sm:max-w-md"
          showCloseButton={false}
          onPointerDownOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Session expiring soon</DialogTitle>
            <DialogDescription>
              You have been inactive. Your session will end when the timer reaches zero.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4 text-center">
            <p className="text-4xl font-semibold tabular-nums tracking-tight">
              {formatCountdown(remainingSeconds)}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">Time remaining</p>
          </div>
          <DialogFooter>
            <Button type="button" onClick={extendSession} className="w-full sm:w-auto">
              Stay signed in
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function clearPortalSessionExpiredFlag() {
  try {
    sessionStorage.removeItem(PORTAL_SESSION_EXPIRED_KEY)
  } catch {
    // ignore
  }
}

export function isPortalSessionExpiredFlagSet(): boolean {
  try {
    return sessionStorage.getItem(PORTAL_SESSION_EXPIRED_KEY) === '1'
  } catch {
    return false
  }
}
