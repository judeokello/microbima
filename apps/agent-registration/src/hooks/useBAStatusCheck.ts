'use client'

import { useEffect, useRef, useCallback } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { useAuth } from './useAuth'
import { checkBrandAmbassadorActiveStatus } from '@/lib/api'
import { toast } from 'sonner'

/**
 * Hook to check and monitor Brand Ambassador active status for all portal users
 * (agents, registration admins, and other staff). Automatically signs out inactive accounts.
 */
export function useBAStatusCheck() {
  const { user } = useAuth()
  const router = useRouter()
  const pathname = usePathname()
  const hasCheckedRef = useRef(false)
  const checkIntervalRef = useRef<NodeJS.Timeout | null>(null)

  const signOutInactive = useCallback(async () => {
    localStorage.removeItem('baInfo')
    await supabase.auth.signOut()
    toast.error('Your account has been deactivated. Please contact your administrator.')
    router.push('/auth/login')
  }, [router])

  const checkBAStatus = useCallback(async () => {
    if (!user) {
      return
    }

    try {
      const status = await checkBrandAmbassadorActiveStatus(user.id)

      if (!status.exists || !status.isActive) {
        await signOutInactive()
      }
    } catch (error) {
      console.error('Error checking BA status:', error)

      // If we get a 404 or 401, treat it as inactive (user might be deactivated)
      if (error instanceof Error) {
        const errorMessage = error.message.toLowerCase()
        if (
          errorMessage.includes('404') ||
          errorMessage.includes('not found') ||
          errorMessage.includes('401') ||
          errorMessage.includes('unauthorized')
        ) {
          await signOutInactive()
        }
      }
      // For other errors, don't sign out - could be temporary network issues
    }
  }, [user, signOutInactive])

  useEffect(() => {
    if (!user) {
      return
    }

    // Check immediately on mount
    void checkBAStatus()
    hasCheckedRef.current = true

    // Periodic check (every 10 seconds)
    checkIntervalRef.current = setInterval(() => {
      void checkBAStatus()
    }, 10000)

    return () => {
      if (checkIntervalRef.current) {
        clearInterval(checkIntervalRef.current)
      }
    }
  }, [user, checkBAStatus])

  // Check on pathname changes as well
  useEffect(() => {
    if (user && hasCheckedRef.current) {
      void checkBAStatus()
    }
  }, [pathname, user, checkBAStatus])

  // Reset check flag when user changes
  useEffect(() => {
    hasCheckedRef.current = false
  }, [user?.id])
}
