'use client'

import { useEffect, useState } from 'react'
import { User } from '@supabase/supabase-js'
import { supabase, ROLES, UserRole, hasRole, hasAnyRole, hasAllRoles } from '@/lib/supabase'
import {
  getRequisitionAccessContext,
  type RequisitionAccessContext,
} from '@/lib/api'

interface UserMetadata {
  roles: string[]
  partnerId?: number
  displayName?: string
  phone?: string
  perRegistrationRateCents?: number
}

interface AuthState {
  user: User | null
  userMetadata: UserMetadata | null
  loading: boolean
  error: string | null
}

const emptyRequisitionAccess: RequisitionAccessContext = {
  canAccessModule: false,
  canCreate: false,
  isFinanceStandIn: false,
  isCeoOwnApprover: false,
  isFinanceOwnApprover: false,
  canViewCompanyDashboard: false,
  canEditFullSetup: false,
  canEditCeoUnavailable: false,
  canOpenSetup: false,
  ceoUnavailable: false,
}

export function useAuth() {
  const [authState, setAuthState] = useState<AuthState>({
    user: null,
    userMetadata: null,
    loading: true,
    error: null
  })
  const [requisitionAccess, setRequisitionAccess] =
    useState<RequisitionAccessContext>(emptyRequisitionAccess)
  const [requisitionAccessLoading, setRequisitionAccessLoading] = useState(false)

  useEffect(() => {
    // Get initial session
    const getInitialSession = async () => {
      try {
        const { data: { session }, error } = await supabase.auth.getSession()

        if (error) {
          setAuthState(prev => ({ ...prev, error: error.message, loading: false }))
          return
        }

        if (session?.user) {
          const userMetadata = session.user.user_metadata as UserMetadata
          setAuthState({
            user: session.user,
            userMetadata,
            loading: false,
            error: null
          })
        } else {
          setAuthState(prev => ({ ...prev, loading: false }))
        }
      } catch (error) {
        setAuthState(prev => ({
          ...prev,
          error: error instanceof Error ? error.message : 'Unknown error',
          loading: false
        }))
      }
    }

    getInitialSession()

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (session?.user) {
          const userMetadata = session.user.user_metadata as UserMetadata
          setAuthState({
            user: session.user,
            userMetadata,
            loading: false,
            error: null
          })
        } else {
          setRequisitionAccess(emptyRequisitionAccess)
          setAuthState({
            user: null,
            userMetadata: null,
            loading: false,
            error: null
          })
        }
      }
    )

    return () => subscription.unsubscribe()
  }, [])

  // Load setup-based requisition access (stand-in / nominated approvers).
  // Depend on user id only — token refresh creates a new user object and must not
  // retrigger this (that caused full-layout loading flashes / remount loops).
  const userId = authState.user?.id
  useEffect(() => {
    if (!userId || authState.loading) {
      return
    }

    let cancelled = false
    setRequisitionAccessLoading(true)

    void (async () => {
      try {
        const ctx = await getRequisitionAccessContext()
        if (!cancelled) {
          setRequisitionAccess(ctx)
        }
      } catch (error) {
        console.error('Failed to load requisition access context:', error)
        if (!cancelled) {
          // Fall back to role-only access below
          setRequisitionAccess(emptyRequisitionAccess)
        }
      } finally {
        if (!cancelled) {
          setRequisitionAccessLoading(false)
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [userId, authState.loading])

  // Role checking functions
  const checkRole = (role: UserRole): boolean => {
    return hasRole(authState.userMetadata, role)
  }

  const checkAnyRole = (roles: UserRole[]): boolean => {
    return hasAnyRole(authState.userMetadata, roles)
  }

  const checkAllRoles = (roles: UserRole[]): boolean => {
    return hasAllRoles(authState.userMetadata, roles)
  }

  // Convenience methods
  const isBrandAmbassador = checkRole(ROLES.BRAND_AMBASSADOR)
  const isRegistrationAdmin = checkRole(ROLES.REGISTRATION_ADMIN)
  const isSetupAdmin = checkRole(ROLES.SETUP_ADMIN)
  const isCustomerCare = checkRole(ROLES.CUSTOMER_CARE)
  const isRequisition = checkRole(ROLES.REQUISITION)
  const isCeo = checkRole(ROLES.CEO)
  const isFinance = checkRole(ROLES.FINANCE)
  const isFinanceStandIn = requisitionAccess.isFinanceStandIn
  const isCeoOwnApprover = requisitionAccess.isCeoOwnApprover
  const isFinanceOwnApprover = requisitionAccess.isFinanceOwnApprover
  // Roles OR named stand-in / nominated approvers (do NOT require requisition role for duties)
  const canAccessRequisitions =
    isRequisition ||
    isCeo ||
    isFinance ||
    isSetupAdmin ||
    requisitionAccess.canAccessModule
  const isAdmin = isRegistrationAdmin

  // Sign out function
  const signOut = async () => {
    const { error } = await supabase.auth.signOut()
    if (error) {
      setAuthState(prev => ({ ...prev, error: error.message }))
    }
  }

  return {
    ...authState,
    loading: authState.loading || (!!authState.user && requisitionAccessLoading),
    // Role checking
    checkRole,
    checkAnyRole,
    checkAllRoles,
    // Convenience properties
    isBrandAmbassador,
    isRegistrationAdmin,
    isSetupAdmin,
    isCustomerCare,
    isRequisition,
    isCeo,
    isFinance,
    isFinanceStandIn,
    isCeoOwnApprover,
    isFinanceOwnApprover,
    canAccessRequisitions,
    canCreateRequisition: isRequisition || requisitionAccess.canCreate,
    canOpenRequisitionSetup: isFinance || isCeo || isFinanceStandIn || requisitionAccess.canOpenSetup,
    isAdmin,
    // Actions
    signOut
  }
}
