'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useAuth } from '@/hooks/useAuth'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from 'sonner'
import { listRequisitions } from '@/lib/api'

interface SubmissionSummary {
  id: string
  shortNumber: string | null
  type: 'REQUISITION' | 'REIMBURSEMENT'
  status: string
  authorUserId: string
  submittedAt: string | null
  totalAmountKes: number
  hasInactiveScheme: boolean
  viewerCanApprove?: boolean
}

interface ListMeta {
  page: number
  pageSize: number
  total: number
}

const PAGE_SIZE = 15

export default function RequisitionsListPage() {
  const {
    isRequisition,
    isCeo,
    isFinance,
    isFinanceStandIn,
    isCeoOwnApprover,
    isFinanceOwnApprover,
    isSetupAdmin,
    loading: authLoading,
  } = useAuth()

  // Company-wide viewers (CEO / finance / stand-ins / nominated own-approvers)
  const canViewCompanyWide =
    isCeo ||
    isFinance ||
    isFinanceStandIn ||
    isCeoOwnApprover ||
    isFinanceOwnApprover ||
    isSetupAdmin

  const [submissions, setSubmissions] = useState<SubmissionSummary[]>([])
  const [meta, setMeta] = useState<ListMeta | null>(null)
  const [loading, setLoading] = useState(false)
  const [page, setPage] = useState(1)
  /** null until auth resolves so we don't flash the wrong default */
  const [listType, setListType] = useState<string | null>(null)

  useEffect(() => {
    if (authLoading || listType !== null) return
    setListType(canViewCompanyWide ? 'all' : 'mine')
  }, [authLoading, canViewCompanyWide, listType])

  const loadSubmissions = useCallback(async () => {
    if (!listType) return
    setLoading(true)
    try {
      const response = (await listRequisitions({
        page,
        pageSize: PAGE_SIZE,
        list: listType,
      })) as { data: SubmissionSummary[]; meta: ListMeta }

      setSubmissions(response.data ?? [])
      setMeta(response.meta ?? null)
    } catch (error) {
      console.error('Failed to load requisitions:', error)
      toast.error('Failed to load requisitions')
    } finally {
      setLoading(false)
    }
  }, [page, listType])

  useEffect(() => {
    void loadSubmissions()
  }, [loadSubmissions])

  function getStatusBadge(status: string, viewerCanApprove?: boolean) {
    const statusMap: Record<
      string,
      { variant: 'default' | 'secondary' | 'destructive' | 'outline'; label: string }
    > = {
      DRAFT: { variant: 'outline', label: 'Draft' },
      PENDING_FIRST_APPROVAL: { variant: 'default', label: 'Waiting First Approval' },
      PENDING_FINANCE: { variant: 'default', label: 'Waiting Finance' },
      READY_TO_PAY: { variant: 'secondary', label: 'Ready to Pay' },
      PAID: { variant: 'secondary', label: 'Paid' },
      WITHDRAWN: { variant: 'outline', label: 'Withdrawn' },
    }
    const config = statusMap[status] || { variant: 'outline' as const, label: status }
    const label =
      viewerCanApprove &&
      (status === 'PENDING_FIRST_APPROVAL' || status === 'PENDING_FINANCE')
        ? 'Waiting your approval'
        : config.label
    return (
      <Badge variant={config.variant} className="whitespace-nowrap">
        {label}
      </Badge>
    )
  }

  function formatDate(dateString: string | null) {
    if (!dateString) return '—'
    return new Date(dateString).toLocaleDateString()
  }

  function formatAmount(amount: number) {
    return `KES ${amount.toLocaleString()}`
  }

  const totalPages = meta ? Math.ceil(meta.total / meta.pageSize) : 1

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-xl font-semibold text-gray-900">Submissions</h2>
          <p className="text-sm text-gray-600">
            {meta ? `${meta.total} total, page ${meta.page} of ${totalPages}` : 'Loading...'}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Select
            value={listType ?? undefined}
            onValueChange={(value) => {
              setPage(1)
              setListType(value)
            }}
            disabled={listType === null}
          >
            <SelectTrigger className="w-[200px]">
              <SelectValue placeholder="Filter" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="mine">My submissions</SelectItem>
              {canViewCompanyWide && <SelectItem value="all">All</SelectItem>}
              {canViewCompanyWide && (
                <SelectItem value="waiting_first">Waiting first approval</SelectItem>
              )}
              {canViewCompanyWide && (
                <SelectItem value="waiting_finance">Waiting finance</SelectItem>
              )}
              {canViewCompanyWide && (
                <SelectItem value="ready_to_pay">Ready to pay</SelectItem>
              )}
            </SelectContent>
          </Select>
          {isRequisition && (
            <Button asChild>
              <Link href="/requisitions/new">New submission</Link>
            </Button>
          )}
        </div>
      </div>

      {loading || listType === null ? (
        <div className="rounded-md border bg-white p-8 text-center text-gray-500">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gray-900 mx-auto" />
          <p className="mt-3">Loading submissions...</p>
        </div>
      ) : submissions.length === 0 ? (
        <div className="rounded-md border bg-white p-8 text-center text-gray-500">
          <p>No submissions found.</p>
          {isRequisition && listType === 'mine' && (
            <Button asChild variant="outline" className="mt-4">
              <Link href="/requisitions/new">Create your first submission</Link>
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="rounded-md border bg-white overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium text-gray-700">Number</th>
                    <th className="px-4 py-3 text-left font-medium text-gray-700">Type</th>
                    <th className="px-4 py-3 text-left font-medium text-gray-700">Status</th>
                    <th className="px-4 py-3 text-left font-medium text-gray-700">Amount</th>
                    <th className="px-4 py-3 text-left font-medium text-gray-700">Submitted</th>
                    <th className="px-4 py-3 text-left font-medium text-gray-700">Flags</th>
                    <th className="px-4 py-3 text-right font-medium text-gray-700">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {submissions.map((submission) => (
                    <tr key={submission.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3">
                        <span className="font-mono text-xs">
                          {submission.shortNumber ?? '(draft)'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-xs">{submission.type}</span>
                      </td>
                      <td className="px-4 py-3">
                        {getStatusBadge(submission.status, submission.viewerCanApprove)}
                      </td>
                      <td className="px-4 py-3 font-medium">
                        {formatAmount(submission.totalAmountKes)}
                      </td>
                      <td className="px-4 py-3 text-gray-600">
                        {formatDate(submission.submittedAt)}
                      </td>
                      <td className="px-4 py-3">
                        {submission.hasInactiveScheme && (
                          <Badge variant="outline" className="text-orange-600 text-xs">
                            Inactive Scheme
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/requisitions/${submission.id}`}>View</Link>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pagination */}
          {meta && totalPages > 1 && (
            <div className="flex items-center justify-between gap-3 px-4 py-3 border rounded-md bg-white">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(Math.max(1, page - 1))}
                disabled={page === 1}
              >
                Previous
              </Button>
              <span className="text-sm text-gray-600">
                Page {page} of {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(Math.min(totalPages, page + 1))}
                disabled={page === totalPages}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
