'use client'

import { useState, useEffect } from 'react'
import { useAuth } from '@/hooks/useAuth'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from 'sonner'
import { getRequisitionDashboard } from '@/lib/api'
import { AlertCircle } from 'lucide-react'

interface StatusAggregate {
  status: string
  count: number
  totalAmount: number
}

interface SlowItem {
  id: string
  shortNumber: string
  authorName: string
  totalAmount: number
  status: string
  currentStageHours: number
}

interface WeeklyMedian {
  weekStart: string
  weekEnd: string
  medianFirstApprovalHours: number | null
  medianFinanceApprovalHours: number | null
  medianPayoutHours: number | null
}

interface StaffDashboard {
  byStatus: StatusAggregate[]
}

interface CompanyDashboard {
  byStatus: StatusAggregate[]
  slowItems: SlowItem[]
  weeklyMedians: WeeklyMedian[]
}

export default function RequisitionsDashboardPage() {
  const {
    isRequisition,
    isCeo,
    isFinance,
    isFinanceStandIn,
    isSetupAdmin,
    loading: authLoading,
  } = useAuth()
  const [loading, setLoading] = useState(true)
  const [scope, setScope] = useState<'staff' | 'company' | null>(null)
  const [staffData, setStaffData] = useState<StaffDashboard | null>(null)
  const [companyData, setCompanyData] = useState<CompanyDashboard | null>(null)

  // Spec: company dashboard for CEO, finance, finance stand-in, and root (read-only)
  const canViewCompany = isCeo || isFinance || isFinanceStandIn || isSetupAdmin
  const canViewStaff = isRequisition
  const canViewDashboard = canViewCompany || canViewStaff

  // Pick default scope once auth/access flags are ready
  useEffect(() => {
    if (authLoading || scope !== null) return
    if (canViewCompany) {
      setScope('company')
    } else if (canViewStaff) {
      setScope('staff')
    }
  }, [authLoading, canViewCompany, canViewStaff, scope])

  useEffect(() => {
    if (!scope) return
    void loadDashboard(scope)
  }, [scope])

  async function loadDashboard(activeScope: 'staff' | 'company') {
    setLoading(true)
    try {
      const data = await getRequisitionDashboard(activeScope)

      if (activeScope === 'staff') {
        setStaffData(data as StaffDashboard)
      } else {
        setCompanyData(data as CompanyDashboard)
      }
    } catch (error) {
      console.error('Failed to load dashboard:', error)
      toast.error('Failed to load dashboard')
    } finally {
      setLoading(false)
    }
  }

  function getStatusLabel(status: string): string {
    const labels: Record<string, string> = {
      DRAFT: 'Draft',
      WAITING_FIRST: 'Waiting first approval',
      APPROVED: 'Approved',
      WAITING_FINANCE: 'Waiting finance',
      DECLINED: 'Declined',
      PENDING_FIRST_APPROVAL: 'Waiting first approval',
      PENDING_FINANCE: 'Waiting finance',
      READY_TO_PAY: 'Ready to pay',
      PAID: 'Paid',
    }
    return labels[status] || status
  }

  if (authLoading) {
    return (
      <div className="rounded-md border bg-white p-6 text-center text-gray-500">
        Loading dashboard...
      </div>
    )
  }

  if (!canViewDashboard) {
    return (
      <div className="rounded-md border bg-white p-6 text-center space-y-3">
        <p className="text-gray-700">
          Dashboard access requires requisition, CEO, finance, or finance stand-in.
        </p>
        <Button asChild variant="outline">
          <Link href="/requisitions">Back</Link>
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-semibold text-gray-900">Requisitions Dashboard</h2>
        {canViewCompany && canViewStaff && scope && (
          <Tabs value={scope} onValueChange={(v) => setScope(v as 'staff' | 'company')}>
            <TabsList>
              <TabsTrigger value="staff">My Dashboard</TabsTrigger>
              <TabsTrigger value="company">Company Dashboard</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      </div>

      {loading || !scope ? (
        <div className="rounded-md border bg-white p-6 text-center text-gray-500">
          Loading dashboard...
        </div>
      ) : scope === 'staff' && staffData ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {staffData.byStatus.map((agg) => (
              <Card key={agg.status}>
                <CardHeader className="pb-3">
                  <CardDescription>{getStatusLabel(agg.status)}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{agg.count}</div>
                  <p className="text-xs text-gray-500 mt-1">
                    KES {agg.totalAmount.toLocaleString()}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>

          {staffData.byStatus.length === 0 && (
            <Card>
              <CardContent className="pt-6 text-center text-gray-500">
                <p>No submissions yet</p>
                <Button asChild className="mt-4" variant="outline">
                  <Link href="/requisitions/new">Create your first submission</Link>
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      ) : scope === 'company' && companyData ? (
        <div className="space-y-6">
          {/* Status aggregates */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {companyData.byStatus.map((agg) => (
              <Card key={agg.status}>
                <CardHeader className="pb-3">
                  <CardDescription>{getStatusLabel(agg.status)}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{agg.count}</div>
                  <p className="text-xs text-gray-500 mt-1">
                    KES {agg.totalAmount.toLocaleString()}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Slow items (>48h) */}
          {companyData.slowItems.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <AlertCircle className="h-5 w-5 text-amber-600" />
                  Slow items (&gt;48 hours)
                </CardTitle>
                <CardDescription>
                  Submissions waiting more than 48 hours in current stage
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {companyData.slowItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between border rounded-md p-3"
                    >
                      <div>
                        <Link
                          href={`/requisitions/${item.id}`}
                          className="font-medium text-blue-600 hover:underline"
                        >
                          {item.shortNumber}
                        </Link>
                        <p className="text-sm text-gray-600">{item.authorName}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-medium">
                          KES {item.totalAmount.toLocaleString()}
                        </p>
                        <p className="text-xs text-gray-500">
                          {Math.round(item.currentStageHours)}h in {getStatusLabel(item.status)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Weekly medians */}
          {companyData.weeklyMedians.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Week-on-week timing (UTC Mon–Sun)</CardTitle>
                <CardDescription>Median hours by approval stage</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {companyData.weeklyMedians.slice(0, 4).map((week) => {
                    const weekStart = new Date(week.weekStart).toLocaleDateString()
                    const weekEnd = new Date(week.weekEnd).toLocaleDateString()

                    return (
                      <div key={week.weekStart} className="border-b pb-4 last:border-b-0">
                        <p className="text-sm font-medium mb-2">
                          {weekStart} – {weekEnd}
                        </p>
                        <div className="grid grid-cols-3 gap-4 text-sm">
                          <div>
                            <p className="text-gray-600">First approval</p>
                            <p className="font-medium">
                              {week.medianFirstApprovalHours
                                ? `${Math.round(week.medianFirstApprovalHours)}h`
                                : '—'}
                            </p>
                          </div>
                          <div>
                            <p className="text-gray-600">Finance approval</p>
                            <p className="font-medium">
                              {week.medianFinanceApprovalHours
                                ? `${Math.round(week.medianFinanceApprovalHours)}h`
                                : '—'}
                            </p>
                          </div>
                          <div>
                            <p className="text-gray-600">Payout</p>
                            <p className="font-medium">
                              {week.medianPayoutHours
                                ? `${Math.round(week.medianPayoutHours)}h`
                                : '—'}
                            </p>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      ) : null}
    </div>
  )
}
