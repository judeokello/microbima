'use client'

import React from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import { useBAStatusCheck } from '@/hooks/useBAStatusCheck'
import { useStaffMfaGate } from '@/hooks/useStaffMfaGate'
import { Button } from '@/components/ui/button'
import { SessionIdleGuard, isPortalSessionExpiredFlagSet } from '@/components/session-idle-guard'
import { SessionExpiredScreen } from '@/components/session-expired-screen'

export default function RequisitionsLayout({ children }: { children: React.ReactNode }) {
  const {
    user,
    userMetadata,
    loading,
    canAccessRequisitions,
    canCreateRequisition,
    canOpenRequisitionSetup,
    isRequisition,
    isCeo,
    isFinance,
    isFinanceStandIn,
    isSetupAdmin,
    signOut,
  } = useAuth()
  const { checking: mfaChecking, needsMfa } = useStaffMfaGate()
  useBAStatusCheck()
  const signedInLabel =
    (userMetadata?.displayName?.trim() ? userMetadata.displayName.trim() : null) ??
    user?.email ??
    null
  const pathname = usePathname()
  const canViewDashboard =
    isRequisition || isCeo || isFinance || isFinanceStandIn || isSetupAdmin

  if (loading || mfaChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gray-900" />
      </div>
    )
  }

  if (!user) {
    if (isPortalSessionExpiredFlagSet()) {
      return <SessionExpiredScreen />
    }
    if (typeof window !== 'undefined') {
      window.location.href = '/auth/login'
    }
    return null
  }

  if (needsMfa) {
    if (typeof window !== 'undefined') {
      window.location.href = '/auth/login'
    }
    return null
  }

  if (!canAccessRequisitions) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="text-center max-w-md">
          <h1 className="text-2xl font-bold text-gray-900 mb-2">Access Denied</h1>
          <p className="text-gray-600 mb-4">
            You need a requisition, CEO, or finance role, or to be named as finance stand-in
            or a CEO/finance own-request approver in setup.
          </p>
          <Button asChild variant="outline">
            <Link href="/dashboard">Back to dashboard</Link>
          </Button>
        </div>
      </div>
    )
  }

  const nav = [
    { href: '/requisitions', label: 'Lists', match: (p: string) => p === '/requisitions' },
    {
      href: '/requisitions/new',
      label: 'New',
      match: (p: string) => p.startsWith('/requisitions/new'),
      show: canCreateRequisition,
    },
    {
      href: '/requisitions/payout',
      label: 'Payout',
      match: (p: string) => p.startsWith('/requisitions/payout'),
      show: isFinance, // FR-018: stand-in cannot record payout
    },
    {
      href: '/requisitions/dashboard',
      label: 'Dashboard',
      match: (p: string) => p.startsWith('/requisitions/dashboard'),
      show: canViewDashboard,
    },
    {
      href: '/requisitions/setup',
      label: 'Setup',
      match: (p: string) => p.startsWith('/requisitions/setup'),
      show: canOpenRequisitionSetup,
    },
  ]

  return (
    <div className="min-h-screen bg-gray-50">
      <SessionIdleGuard enabled={!!user} />
      <header className="border-b bg-white">
        <div className="mx-auto max-w-6xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4 flex-wrap">
            <Link href="/dashboard" className="text-sm text-gray-500 hover:text-gray-800">
              ← Dashboard
            </Link>
            <h1 className="text-lg font-semibold text-gray-900">Requisitions</h1>
            <nav className="flex gap-2 flex-wrap">
              {nav
                .filter((item) => item.show === undefined || item.show)
                .map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`text-sm px-2 py-1 rounded ${
                      item.match(pathname ?? '')
                        ? 'bg-gray-900 text-white'
                        : 'text-gray-700 hover:bg-gray-100'
                    }`}
                  >
                    {item.label}
                  </Link>
                ))}
            </nav>
          </div>
          <div className="flex items-center gap-3">
            {signedInLabel ? (
              <span className="text-sm text-gray-600 truncate max-w-[14rem]" title={signedInLabel}>
                {signedInLabel}
              </span>
            ) : null}
            <Button variant="ghost" size="sm" onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  )
}
