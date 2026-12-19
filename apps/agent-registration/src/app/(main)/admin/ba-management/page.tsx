'use client'

import { useState, useEffect, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Loader2, Plus, Edit, Key, History, Circle, Shield, ShieldOff, Archive } from 'lucide-react'
import { getBrandAmbassadors, BrandAmbassador } from '@/lib/api'
import { maskPhoneNumber } from '@/lib/data-masking'
import { Badge } from '@/components/ui/badge'
import EditBADialog from './_components/edit-ba-dialog'
import ChangePasswordDialog from './_components/change-password-dialog'
import LoginHistorySheet from './_components/login-history-sheet'
import { PageHeader } from '@/components/app-page-header'

type StatusTab = 'active' | 'archived' | 'staff'

export default function BAManagementPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [brandAmbassadors, setBrandAmbassadors] = useState<BrandAmbassador[]>([])
  const [statusTab, setStatusTab] = useState<StatusTab>('active')
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [selectedBA, setSelectedBA] = useState<BrandAmbassador | null>(null)
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false)
  const [selectedBAForPassword, setSelectedBAForPassword] = useState<BrandAmbassador | null>(null)
  const [historySheetOpen, setHistorySheetOpen] = useState(false)
  const [selectedBAForHistory, setSelectedBAForHistory] = useState<BrandAmbassador | null>(null)

  useEffect(() => {
    void loadData()
  }, [])

  const loadData = async () => {
    try {
      const baData = await getBrandAmbassadors()
      setBrandAmbassadors(baData)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load data')
    } finally {
      setLoading(false)
    }
  }

  const activeBrandAmbassadors = useMemo(
    () => brandAmbassadors.filter((ba) => ba.isActive),
    [brandAmbassadors]
  )

  const archivedBrandAmbassadors = useMemo(
    () => brandAmbassadors.filter((ba) => !ba.isActive),
    [brandAmbassadors]
  )

  const staffBrandAmbassadors = useMemo(
    () => brandAmbassadors.filter((ba) => ba.isStaff === true),
    [brandAmbassadors]
  )

  const handleEditClick = (ba: BrandAmbassador) => {
    setSelectedBA(ba)
    setEditDialogOpen(true)
  }

  const handlePasswordClick = (ba: BrandAmbassador) => {
    setSelectedBAForPassword(ba)
    setPasswordDialogOpen(true)
  }

  const handleHistoryClick = (ba: BrandAmbassador) => {
    setSelectedBAForHistory(ba)
    setHistorySheetOpen(true)
  }

  const handleEditSuccess = () => {
    void loadData()
  }

  const handlePasswordSuccess = () => {
    void loadData()
  }

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-KE', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    })
  }

  const formatLastLogin = (dateString: string | null | undefined) => {
    if (!dateString) return '—'
    return formatDate(dateString)
  }

  const tabMeta: Record<StatusTab, { title: string; description: string }> = {
    active: {
      title: `Active Brand Ambassadors (${activeBrandAmbassadors.length})`,
      description: 'View and manage active brand ambassadors',
    },
    archived: {
      title: `Archived Brand Ambassadors (${archivedBrandAmbassadors.length})`,
      description: 'View and manage archived brand ambassadors',
    },
    staff: {
      title: `Staff (${staffBrandAmbassadors.length})`,
      description: 'View and manage internal staff accounts',
    },
  }

  const renderTable = (
    rows: BrandAmbassador[],
    emptyMessage: string,
    showRegisterCta: boolean,
    options?: { showStaffPill?: boolean; showArchivedMarker?: boolean },
  ) => {
    if (rows.length === 0) {
      return (
        <div className="text-center py-8">
          <p className="text-muted-foreground mb-4">{emptyMessage}</p>
          {showRegisterCta && (
            <Button onClick={() => router.push('/admin/ba-registration')}>
              <Plus className="mr-2 h-4 w-4" />
              Register First BA
            </Button>
          )}
        </div>
      )
    }

    return (
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Display Name</TableHead>
              <TableHead>Last login</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Customers registered</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((ba) => (
              <TableRow key={ba.id}>
                <TableCell className="font-medium">
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-flex"
                      title={ba.isOnline ? 'Online' : 'Offline'}
                      aria-label={ba.isOnline ? 'Online' : 'Offline'}
                    >
                      <Circle
                        className={`h-2.5 w-2.5 shrink-0 ${
                          ba.isOnline
                            ? 'fill-green-500 text-green-500'
                            : 'fill-muted-foreground/30 text-muted-foreground/30'
                        }`}
                        aria-hidden
                      />
                    </span>
                    <span>
                      {ba.displayName ?? 'N/A'}
                      {ba.email ? ` (${ba.email})` : ''}
                    </span>
                    {ba.isStaff ? (
                      <span
                        className="inline-flex"
                        title={ba.mfaEnrolled ? 'Authenticator enrolled' : 'Authenticator not enrolled'}
                        aria-label={ba.mfaEnrolled ? 'Authenticator enrolled' : 'Authenticator not enrolled'}
                      >
                        {ba.mfaEnrolled ? (
                          <Shield className="h-4 w-4 text-emerald-600" aria-hidden />
                        ) : (
                          <ShieldOff className="h-4 w-4 text-muted-foreground" aria-hidden />
                        )}
                      </span>
                    ) : null}
                    {options?.showArchivedMarker && !ba.isActive ? (
                      <span
                        className="inline-flex"
                        title="Archived"
                        aria-label="Archived"
                      >
                        <Archive className="h-4 w-4 text-muted-foreground" aria-hidden />
                      </span>
                    ) : null}
                    {options?.showStaffPill && ba.isStaff ? (
                      <Badge className="border-transparent bg-purple-600 text-white hover:bg-purple-600">
                        staff
                      </Badge>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell>
                  {formatLastLogin(ba.lastSignInAt)}
                </TableCell>
                <TableCell>
                  {maskPhoneNumber(ba.phoneNumber)}
                </TableCell>
                <TableCell>
                  {ba.customersRegistered ?? 0}
                </TableCell>
                <TableCell>
                  {formatDate(ba.createdAt)}
                </TableCell>
                <TableCell>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleEditClick(ba)}
                      title="Edit Brand Ambassador"
                    >
                      <Edit className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handlePasswordClick(ba)}
                      title="Change Password"
                    >
                      <Key className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleHistoryClick(ba)}
                      title="View login history"
                    >
                      <History className="h-4 w-4" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8">
        <Loader2 className="h-8 w-8 animate-spin" />
        <span className="ml-2">Loading brand ambassadors...</span>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agent Management"
        description="Manage agents and their account details"
        actions={
          <Button onClick={() => router.push('/admin/ba-registration')}>
            <Plus className="mr-2 h-4 w-4" />
            New Agent
          </Button>
        }
      />

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{tabMeta[statusTab].title}</CardTitle>
          <CardDescription>{tabMeta[statusTab].description}</CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs
            value={statusTab}
            onValueChange={(value) => setStatusTab(value as StatusTab)}
          >
            <TabsList className="mb-4">
              <TabsTrigger value="active">
                Active ({activeBrandAmbassadors.length})
              </TabsTrigger>
              <TabsTrigger value="archived">
                Archived ({archivedBrandAmbassadors.length})
              </TabsTrigger>
              <TabsTrigger value="staff">
                Staff ({staffBrandAmbassadors.length})
              </TabsTrigger>
            </TabsList>
            <TabsContent value="active">
              {renderTable(
                activeBrandAmbassadors,
                'No active brand ambassadors found',
                brandAmbassadors.length === 0,
                { showStaffPill: true },
              )}
            </TabsContent>
            <TabsContent value="archived">
              {renderTable(
                archivedBrandAmbassadors,
                'No archived brand ambassadors found',
                false
              )}
            </TabsContent>
            <TabsContent value="staff">
              {renderTable(
                staffBrandAmbassadors,
                'No staff accounts found',
                false,
                { showArchivedMarker: true },
              )}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      {selectedBA && (
        <EditBADialog
          brandAmbassador={selectedBA}
          open={editDialogOpen}
          onOpenChange={setEditDialogOpen}
          onSuccess={handleEditSuccess}
        />
      )}

      {selectedBAForPassword && (
        <ChangePasswordDialog
          brandAmbassadorId={selectedBAForPassword.id}
          brandAmbassadorName={selectedBAForPassword.displayName ?? 'Brand Ambassador'}
          isStaff={selectedBAForPassword.isStaff === true}
          mfaEnrolled={selectedBAForPassword.mfaEnrolled === true}
          open={passwordDialogOpen}
          onOpenChange={setPasswordDialogOpen}
          onSuccess={handlePasswordSuccess}
        />
      )}

      <LoginHistorySheet
        brandAmbassadorId={selectedBAForHistory?.id ?? null}
        brandAmbassadorName={selectedBAForHistory?.displayName ?? 'Brand Ambassador'}
        open={historySheetOpen}
        onOpenChange={(open) => {
          setHistorySheetOpen(open)
          if (!open) {
            setSelectedBAForHistory(null)
          }
        }}
      />
    </div>
  )
}
