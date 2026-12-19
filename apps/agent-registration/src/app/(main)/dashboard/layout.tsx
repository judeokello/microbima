'use client'

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AppChromeMain } from '@/components/app-page-header';
import { useAuth } from '@/hooks/useAuth';
import { useBAStatusCheck } from '@/hooks/useBAStatusCheck';
import { useStaffMfaGate } from '@/hooks/useStaffMfaGate';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTrigger, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { useIsMobile } from '@/hooks/use-mobile';
import { LogOut, User, Settings, Search, Home, UserPlus, ClipboardList, Menu, RefreshCw, Hospital, ClipboardPen, MessageSquare, Layers, Wallet } from 'lucide-react';
import { ExpandableNavGroup } from '@/components/messaging/expandable-nav-group';
import { SessionIdleGuard, isPortalSessionExpiredFlagSet } from '@/components/session-idle-guard';
import { SessionExpiredScreen } from '@/components/session-expired-screen';

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const {
    user,
    userMetadata,
    isBrandAmbassador,
    isAdmin,
    isCustomerCare,
    isRegistrationAdmin,
    canAccessRequisitions,
    signOut,
    loading,
  } = useAuth();
  const pathname = usePathname();
  const isMobile = useIsMobile();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { checking: mfaChecking, needsMfa } = useStaffMfaGate();

  // Check BA active status during active sessions
  useBAStatusCheck();

  if (loading || mfaChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gray-900 mx-auto"></div>
          <p className="mt-2 text-gray-600">Loading...</p>
        </div>
      </div>
    );
  }

  // If user is not authenticated, redirect to login (unless idle expiry — show CTA instead)
  if (!user) {
    if (isPortalSessionExpiredFlagSet()) {
      return <SessionExpiredScreen />;
    }
    window.location.href = '/auth/login';
    return null;
  }

  if (needsMfa) {
    window.location.href = '/auth/login';
    return null;
  }

  // Agents, customer care, and registration admins can use the dashboard
  const canAccessDashboard = isBrandAmbassador || isCustomerCare || isRegistrationAdmin
  if (!canAccessDashboard) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-gray-900 mb-4">Access Denied</h1>
          <p className="text-gray-600 mb-4">You don't have permission to access the dashboard.</p>
          {isAdmin && (
            <Button asChild>
              <Link href="/admin">Go to Admin Dashboard</Link>
            </Button>
          )}
        </div>
      </div>
    );
  }

  const SidebarContent = () => (
    <>
      <div className="mb-6">
        <h2 className="text-xl font-bold mb-2">Agent Dashboard</h2>
        <div className="flex items-center space-x-2 text-sm text-gray-300">
          <User className="h-4 w-4" />
          <span>{userMetadata?.displayName ?? user?.email}</span>
        </div>
      </div>

      <nav className="space-y-2">
        <Link
          href="/dashboard"
          className={`flex items-center px-3 py-2 rounded-md hover:bg-white/10 transition-colors ${
            pathname === '/dashboard' ? 'bg-white/10' : ''
          }`}
          onClick={() => isMobile && setSidebarOpen(false)}
        >
          <Home className="h-4 w-4 mr-2" />
          Dashboard
        </Link>
        <Link
          href="/dashboard/search"
          className={`flex items-center px-3 py-2 rounded-md hover:bg-white/10 transition-colors ${
            pathname === '/dashboard/search' ? 'bg-white/10' : ''
          }`}
          onClick={() => isMobile && setSidebarOpen(false)}
        >
          <Search className="h-4 w-4 mr-2" />
          Find Customer
        </Link>
        <Link
          href="/register"
          className={`flex items-center px-3 py-2 rounded-md hover:bg-white/10 transition-colors ${
            pathname?.startsWith('/register') ? 'bg-white/10' : ''
          }`}
          onClick={() => isMobile && setSidebarOpen(false)}
        >
          <UserPlus className="h-4 w-4 mr-2" />
          Register Customer
        </Link>
        <Link
          href="/dashboard/registrations"
          className={`flex items-center px-3 py-2 rounded-md hover:bg-white/10 transition-colors ${
            pathname === '/dashboard/registrations' ? 'bg-white/10' : ''
          }`}
          onClick={() => isMobile && setSidebarOpen(false)}
        >
          <ClipboardList className="h-4 w-4 mr-2" />
          My Registrations
        </Link>
        <Link
          href="/dashboard/recovery"
          className={`flex items-center px-3 py-2 rounded-md hover:bg-white/10 transition-colors ${
            pathname === '/dashboard/recovery' ? 'bg-white/10' : ''
          }`}
          onClick={() => isMobile && setSidebarOpen(false)}
        >
          <RefreshCw className="h-4 w-4 mr-2" />
          Policy Recovery
        </Link>
        <Link
          href="/dashboard/providers"
          className={`flex items-center px-3 py-2 rounded-md hover:bg-white/10 transition-colors ${
            pathname?.startsWith('/dashboard/providers') ? 'bg-white/10' : ''
          }`}
          onClick={() => isMobile && setSidebarOpen(false)}
        >
          <Hospital className="h-4 w-4 mr-2" />
          Providers
        </Link>

        <ExpandableNavGroup
          title="Messaging"
          pathname={pathname}
          onNavigate={() => isMobile && setSidebarOpen(false)}
          items={[
            {
              href: '/dashboard/messages',
              label: 'Messages',
              icon: MessageSquare,
              match: (p) => !!p?.startsWith('/dashboard/messages'),
            },
          ]}
        />

        {canAccessRequisitions && (
          <Link
            href="/requisitions"
            className={`flex items-center px-3 py-2 rounded-md hover:bg-white/10 transition-colors ${
              pathname?.startsWith('/requisitions') ? 'bg-white/10' : ''
            }`}
            onClick={() => isMobile && setSidebarOpen(false)}
          >
            <Wallet className="h-4 w-4 mr-2" />
            Requisitions
          </Link>
        )}

        {isCustomerCare && !isAdmin && (
          <Link
            href="/admin/schemes"
            className={`flex items-center px-3 py-2 rounded-md hover:bg-white/10 transition-colors ${
              pathname?.startsWith('/admin/schemes') ? 'bg-white/10' : ''
            }`}
            onClick={() => isMobile && setSidebarOpen(false)}
          >
            <Layers className="h-4 w-4 mr-2" />
            Schemes
          </Link>
        )}

        {(isCustomerCare || isRegistrationAdmin) && (
          <ExpandableNavGroup
            title="Utilities"
            pathname={pathname}
            onNavigate={() => isMobile && setSidebarOpen(false)}
            items={[
              {
                href: '/dashboard/missing-information',
                label: 'Missing Information',
                icon: ClipboardPen,
                match: (p) => p === '/dashboard/missing-information',
              },
            ]}
          />
        )}

        {isAdmin && (
          <Link
            href="/admin"
            className="flex items-center px-3 py-2 rounded-md hover:bg-white/10 transition-colors"
            onClick={() => isMobile && setSidebarOpen(false)}
          >
            <Settings className="h-4 w-4 mr-2" />
            Admin Dashboard
          </Link>
        )}
      </nav>

      <div className="mt-6 space-y-4">
        <Button
          variant="outline"
          size="sm"
          onClick={signOut}
          className="w-full bg-transparent border-white/20 text-white hover:bg-white/10"
        >
          <LogOut className="h-4 w-4 mr-2" />
          Sign Out
        </Button>
      </div>
    </>
  );

  return (
    <div className="flex min-h-screen">
      <SessionIdleGuard enabled={!!user} />
      {/* Mobile Hamburger Menu */}
      {isMobile && (
        <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
          <SheetTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="fixed top-4 left-4 z-50 md:hidden"
            >
              <Menu className="h-6 w-6" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="w-64 p-4 text-white" style={{ backgroundColor: '#2D1B69' }}>
            <SheetHeader>
              <SheetTitle className="sr-only">Navigation Menu</SheetTitle>
              <SheetDescription className="sr-only">Main navigation menu for the agent dashboard</SheetDescription>
            </SheetHeader>
            <SidebarContent />
          </SheetContent>
        </Sheet>
      )}

      {/* Dashboard Sidebar - Hidden on mobile, visible on desktop */}
      <aside className="hidden md:block w-64 text-white p-4" style={{ backgroundColor: '#2D1B69' }}>
        <SidebarContent />
      </aside>

      <AppChromeMain showLogo={!isMobile}>{children}</AppChromeMain>
    </div>
  );
}