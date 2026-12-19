'use client'

import { useEffect, useState } from 'react'
import { requiresStaffMfa } from '@/lib/supabase'
import { staffSessionNeedsMfa } from '@/lib/staff-mfa'
import { checkBrandAmbassadorActiveStatus } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'

export function useStaffMfaGate() {
  const { user, userMetadata, loading } = useAuth()
  const [checking, setChecking] = useState(true)
  const [needsMfa, setNeedsMfa] = useState(false)
  const userId = user?.id

  useEffect(() => {
    if (loading) {
      return
    }

    if (!userId) {
      setNeedsMfa(false)
      setChecking(false)
      return
    }

    let cancelled = false
    setChecking(true)
    void (async () => {
      let staffAccount = requiresStaffMfa(userMetadata)
      try {
        const status = await checkBrandAmbassadorActiveStatus(userId)
        staffAccount = staffAccount || status.isStaff
      } catch {
        // Fall back to role-based detection if the status check fails.
      }
      if (!staffAccount) {
        return false
      }
      return staffSessionNeedsMfa()
    })()
      .then((needs) => {
        if (!cancelled) {
          setNeedsMfa(needs)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setNeedsMfa(true)
        }
      })
      .finally(() => {
        if (!cancelled) {
          setChecking(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [loading, userId, userMetadata])

  return { checking, needsMfa }
}
