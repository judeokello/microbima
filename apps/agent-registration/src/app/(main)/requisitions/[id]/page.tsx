'use client'

import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import { useAuth } from '@/hooks/useAuth'
import {
  getRequisition,
  decideRequisitionLines,
  getRequisitionFileDownloadUrl,
  nudgeRequisition,
  withdrawRequisition,
} from '@/lib/api'
import { Download, FileText, AlertCircle, Bell } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

type LineDecision = 'APPROVED' | 'DECLINED' | null
type ApprovalStage = 'FIRST' | 'FINANCE'

interface LineState {
  lineId: string
  decision: LineDecision
  declineNote: string
}

export default function RequisitionDetailPage() {
  const params = useParams()
  const router = useRouter()
  const { isFinance, user } = useAuth()
  const id = typeof params?.id === 'string' ? params.id : ''
  const currentUserId = user?.id ?? null

  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [withdrawing, setWithdrawing] = useState(false)
  const [submission, setSubmission] = useState<any>(null)
  const [lineStates, setLineStates] = useState<Record<string, LineState>>({})
  const [error, setError] = useState<string | null>(null)
  const [nudgeDialogOpen, setNudgeDialogOpen] = useState(false)
  const [nudgeNote, setNudgeNote] = useState('')
  const [nudging, setNudging] = useState(false)

  useEffect(() => {
    if (!id) return

    const loadData = async () => {
      try {
        setLoading(true)
        const response = await getRequisition(id)

        setSubmission((response as any).data)

        // Initialize line states
        const states: Record<string, LineState> = {}
        ;((response as any).data.lines || []).forEach((line: any) => {
          states[line.id] = {
            lineId: line.id,
            decision: null,
            declineNote: '',
          }
        })
        setLineStates(states)
      } catch (err) {
        console.error('Failed to load submission:', err)
        setError('Failed to load submission details')
        toast.error('Failed to load submission details')
      } finally {
        setLoading(false)
      }
    }

    loadData()
  }, [id, toast])

  const handleLineDecisionChange = (lineId: string, decision: LineDecision) => {
    setLineStates((prev) => ({
      ...prev,
      [lineId]: {
        ...prev[lineId],
        decision,
        declineNote: decision === 'DECLINED' ? prev[lineId].declineNote : '',
      },
    }))
  }

  const handleDeclineNoteChange = (lineId: string, note: string) => {
    setLineStates((prev) => ({
      ...prev,
      [lineId]: {
        ...prev[lineId],
        declineNote: note,
      },
    }))
  }

  const handleSubmitDecisions = async (stage: ApprovalStage) => {
    try {
      setSubmitting(true)

      // Validate that all lines have decisions
      const lines = Object.values(lineStates).filter((ls) => ls.decision !== null)
      if (lines.length === 0) {
        toast.error('Please make at least one decision before submitting')
        return
      }

      // Validate decline notes
      const missingNotes = lines.filter((ls) => ls.decision === 'DECLINED' && !ls.declineNote.trim())
      if (missingNotes.length > 0) {
        toast.error('Please provide a reason for each declined line')
        return
      }

      await decideRequisitionLines(id, {
        stage,
        lines: lines.map((ls) => ({
          lineId: ls.lineId,
          decision: ls.decision!,
          declineNote: ls.decision === 'DECLINED' ? ls.declineNote : undefined,
        })),
      })

      toast.success('Your decisions have been recorded successfully')

      // Reload the page
      router.refresh()
      window.location.reload()
    } catch (err) {
      console.error('Failed to submit decisions:', err)
      toast.error('Failed to submit decisions')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDownloadFile = async (fileId: string, fileName: string) => {
    try {
      const response = (await getRequisitionFileDownloadUrl(id, fileId)) as any
      const url = response.data?.url
      if (url) {
        window.open(url, '_blank')
      }
    } catch (err) {
      console.error('Failed to download file:', err)
      toast.error('Failed to download file')
    }
  }

  const isDecisionPending = (decision: string | null | undefined) =>
    !decision || decision === 'PENDING'

  const getStatusBadge = (status: string) => {
    const variants: Record<string, 'default' | 'secondary' | 'outline' | 'destructive'> = {
      DRAFT: 'outline',
      PENDING_FIRST_APPROVAL: 'secondary',
      PENDING_FINANCE: 'secondary',
      READY_TO_PAY: 'default',
      PAID: 'default',
    }

    let label = status.replace(/_/g, ' ')
    if (submission?.viewerCanApprove) {
      if (status === 'PENDING_FIRST_APPROVAL' || status === 'PENDING_FINANCE') {
        label = 'PENDING YOUR APPROVAL'
      }
    }

    return <Badge variant={variants[status] || 'outline'}>{label}</Badge>
  }

  const getLineDecisionBadge = (decision: string | null) => {
    if (isDecisionPending(decision)) return <Badge variant="outline">PENDING</Badge>
    if (decision === 'APPROVED') return <Badge className="bg-green-600">APPROVED</Badge>
    if (decision === 'DECLINED') return <Badge variant="destructive">DECLINED</Badge>
    return <Badge variant="outline">{decision}</Badge>
  }

  const canApproveFirst = () =>
    !!submission?.viewerCanApprove && submission?.viewerApprovalStage === 'FIRST'

  const canApproveFinance = () =>
    !!submission?.viewerCanApprove && submission?.viewerApprovalStage === 'FINANCE'

  const getPendingLines = () => {
    if (!submission?.lines) return []
    if (canApproveFirst()) {
      return submission.lines.filter((line: any) => isDecisionPending(line.firstDecision))
    }
    if (canApproveFinance()) {
      return submission.lines.filter(
        (line: any) =>
          line.firstDecision === 'APPROVED' && isDecisionPending(line.financeDecision),
      )
    }
    return []
  }

  const canNudge = () => {
    return (
      isFinance &&
      (submission?.status === 'WAITING_FIRST' ||
        submission?.status === 'PENDING_FIRST_APPROVAL')
    )
  }

  const isAuthor = !!currentUserId && submission?.authorUserId === currentUserId

  const hasAnyFirstDecision = () => {
    if (!submission?.lines?.length) return false
    return submission.lines.some(
      (line: any) => line.firstDecision && line.firstDecision !== 'PENDING',
    )
  }

  /** Author can edit a draft, or withdraw+edit before any first decision (FR-011) */
  const canEdit = () => {
    if (!isAuthor) return false
    if (submission?.status === 'DRAFT') return true
    return (
      submission?.status === 'PENDING_FIRST_APPROVAL' && !hasAnyFirstDecision()
    )
  }

  function schemeLabel(line: any): string {
    return (
      line.scheme?.schemeName ??
      line.schemeNameAtSubmit ??
      (line.schemeId != null ? `Scheme #${line.schemeId}` : 'Unknown Scheme')
    )
  }

  const handleEditDraft = async () => {
    if (!canEdit()) return

    if (submission?.status === 'DRAFT') {
      router.push(`/requisitions/new?draftId=${id}`)
      return
    }

    setWithdrawing(true)
    try {
      await withdrawRequisition(id)
      router.push(`/requisitions/new?draftId=${id}`)
    } catch (err) {
      console.error('Failed to open draft for editing:', err)
      toast.error('Failed to open draft for editing')
    } finally {
      setWithdrawing(false)
    }
  }

  const handleNudge = async () => {
    if (!nudgeNote.trim()) {
      toast.error('Nudge note is required')
      return
    }

    setNudging(true)
    try {
      await nudgeRequisition(id, nudgeNote)
      toast.success('Nudge sent successfully')
      setNudgeDialogOpen(false)
      setNudgeNote('')

      // Reload submission to show nudge in activity
      const response = await getRequisition(id)
      setSubmission((response as any).data)
    } catch (err) {
      console.error('Failed to nudge:', err)
      toast.error('Failed to send nudge')
    } finally {
      setNudging(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-semibold text-gray-900">Submission</h2>
          <Button asChild variant="outline" size="sm">
            <Link href="/requisitions">Back</Link>
          </Button>
        </div>
        <div className="rounded-md border bg-white p-6 text-center text-gray-500">Loading...</div>
      </div>
    )
  }

  if (error || !submission) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-semibold text-gray-900">Submission</h2>
          <Button asChild variant="outline" size="sm">
            <Link href="/requisitions">Back</Link>
          </Button>
        </div>
        <div className="rounded-md border border-red-200 bg-red-50 p-6 text-center text-red-700">
          {error || 'Submission not found'}
        </div>
      </div>
    )
  }

  const pendingLines = getPendingLines()
  const showApprovalControls = pendingLines.length > 0

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-gray-900">
            {submission.shortNumber || 'Draft'}
          </h2>
          <p className="text-sm text-gray-600">
            {submission.type} • {getStatusBadge(submission.status)}
          </p>
        </div>
        <div className="flex gap-2">
          {canEdit() && (
            <Button
              size="sm"
              onClick={() => void handleEditDraft()}
              disabled={withdrawing}
            >
              {withdrawing ? 'Opening...' : 'Edit draft'}
            </Button>
          )}
          {isFinance &&
            submission.status === 'READY_TO_PAY' &&
            !submission.payout && (
              <Button asChild size="sm">
                <Link href={`/requisitions/payout?submissionId=${id}`}>Record payout</Link>
              </Button>
            )}
          {canNudge() && (
            <Dialog open={nudgeDialogOpen} onOpenChange={setNudgeDialogOpen}>
              <DialogTrigger asChild>
                <Button variant="outline" size="sm">
                  <Bell className="h-4 w-4 mr-2" />
                  Nudge
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Nudge first approver</DialogTitle>
                  <DialogDescription>
                    Send an in-portal note, email, and SMS (if enabled) to the first approver
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-2">
                  <Label htmlFor="nudge-note">Note</Label>
                  <Textarea
                    id="nudge-note"
                    placeholder="Reminder to approve..."
                    value={nudgeNote}
                    onChange={(e) => setNudgeNote(e.target.value)}
                    rows={4}
                  />
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setNudgeDialogOpen(false)}>
                    Cancel
                  </Button>
                  <Button onClick={handleNudge} disabled={nudging}>
                    {nudging ? 'Sending...' : 'Send nudge'}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
          <Button asChild variant="outline" size="sm">
            <Link href="/requisitions">Back</Link>
          </Button>
        </div>
      </div>

      {/* Inactive scheme warning */}
      {submission.hasInactiveScheme && (
        <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          <AlertCircle className="h-4 w-4" />
          <span>One or more schemes were inactive when this submission was created</span>
        </div>
      )}

      {/* Summary Card */}
      <Card>
        <CardHeader>
          <CardTitle>Summary</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex justify-between gap-4">
            <span className="text-gray-600">Submitted by:</span>
            <span className="font-medium text-right">
              {submission.authorDisplayName || 'Unknown'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Total Amount:</span>
            <span className="font-semibold">KES {submission.totalAmountKes.toLocaleString()}</span>
          </div>
          {(submission.status === 'PENDING_FIRST_APPROVAL' ||
            submission.status === 'PENDING_FINANCE') && (
            <div className="flex justify-between gap-4">
              <span className="text-gray-600">Waiting on:</span>
              <span className="font-medium text-right">
                {submission.viewerCanApprove
                  ? 'You'
                  : submission.pendingApproverDisplayName || 'Approver'}
              </span>
            </div>
          )}
          {submission.neededByDate && (
            <div className="flex justify-between">
              <span className="text-gray-600">Needed By:</span>
              <span>{new Date(submission.neededByDate).toLocaleDateString()}</span>
            </div>
          )}
          {submission.submittedAt && (
            <div className="flex justify-between">
              <span className="text-gray-600">Submitted:</span>
              <span>{new Date(submission.submittedAt).toLocaleString()}</span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Lines */}
      <Card>
        <CardHeader>
          <CardTitle>Line Items</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {submission.lines.map((line: any, index: number) => {
            const isPending =
              (canApproveFirst() && isDecisionPending(line.firstDecision)) ||
              (canApproveFinance() &&
                line.firstDecision === 'APPROVED' &&
                isDecisionPending(line.financeDecision))

            return (
              <div key={line.id} className="rounded-lg border p-4 space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">Line {index + 1}</span>
                      <Badge variant="outline">{schemeLabel(line)}</Badge>
                      {line.schemeInactiveAtSubmit && (
                        <Badge variant="outline" className="border-amber-500 text-amber-700">
                          Inactive
                        </Badge>
                      )}
                    </div>
                    <p className="text-sm text-gray-600">{line.description}</p>
                    <p className="text-sm">
                      <span className="text-gray-600">Purpose:</span> {line.purpose?.name || '—'}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-semibold">
                      KES {line.amountKes.toLocaleString()}
                    </div>
                    <div className="mt-1 space-y-1">
                      <div className="text-xs text-gray-600">
                        First: {getLineDecisionBadge(line.firstDecision)}
                      </div>
                      <div className="text-xs text-gray-600">
                        Finance: {getLineDecisionBadge(line.financeDecision)}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Decline notes */}
                {line.firstDeclineNote && (
                  <div className="rounded bg-red-50 p-2 text-sm text-red-800">
                    <span className="font-medium">First decline:</span> {line.firstDeclineNote}
                  </div>
                )}
                {line.financeDeclineNote && (
                  <div className="rounded bg-red-50 p-2 text-sm text-red-800">
                    <span className="font-medium">Finance decline:</span>{' '}
                    {line.financeDeclineNote}
                  </div>
                )}

                {/* Decision controls */}
                {isPending && showApprovalControls && (
                  <div className="space-y-3 border-t pt-3">
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant={lineStates[line.id]?.decision === 'APPROVED' ? 'default' : 'outline'}
                        onClick={() => handleLineDecisionChange(line.id, 'APPROVED')}
                        className="flex-1"
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant={
                          lineStates[line.id]?.decision === 'DECLINED' ? 'destructive' : 'outline'
                        }
                        onClick={() => handleLineDecisionChange(line.id, 'DECLINED')}
                        className="flex-1"
                      >
                        Decline
                      </Button>
                    </div>
                    {lineStates[line.id]?.decision === 'DECLINED' && (
                      <div className="space-y-2">
                        <Label htmlFor={`note-${line.id}`} className="text-xs">
                          Decline reason (required)
                        </Label>
                        <Textarea
                          id={`note-${line.id}`}
                          value={lineStates[line.id]?.declineNote || ''}
                          onChange={(e) => handleDeclineNoteChange(line.id, e.target.value)}
                          placeholder="Provide a reason for declining this line"
                          rows={2}
                          className="text-sm"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </CardContent>
      </Card>

      {/* Approval actions */}
      {showApprovalControls && (
        <Card className="border-blue-200 bg-blue-50">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-blue-900">Review and decide on pending lines</p>
                <p className="text-sm text-blue-700">
                  {pendingLines.length} line{pendingLines.length !== 1 ? 's' : ''} waiting for your
                  decision
                </p>
              </div>
              <Button
                onClick={() =>
                  handleSubmitDecisions(canApproveFirst() ? 'FIRST' : 'FINANCE')
                }
                disabled={
                  submitting ||
                  Object.values(lineStates).every((ls) => ls.decision === null)
                }
              >
                {submitting ? 'Submitting...' : 'Submit Decisions'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Files */}
      {submission.files && submission.files.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Attachments</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {submission.files.map((file: any) => (
              <div
                key={file.id}
                className="flex items-center justify-between rounded-md border p-3"
              >
                <div className="flex items-center gap-3">
                  <FileText className="h-5 w-5 text-gray-500" />
                  <div>
                    <p className="text-sm font-medium">{file.originalFileName}</p>
                    <p className="text-xs text-gray-500">
                      {(file.sizeBytes / 1024).toFixed(1)} KB
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => handleDownloadFile(file.id, file.originalFileName)}
                >
                  <Download className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Payout */}
      {isFinance && submission.status === 'READY_TO_PAY' && !submission.payout && (
        <Card className="border-green-200 bg-green-50">
          <CardContent className="pt-6 flex items-center justify-between gap-4">
            <div>
              <p className="font-medium text-green-900">Ready to record payment details</p>
              <p className="text-sm text-green-800">
                Capture M-Pesa or cheque details. This does not send money from the portal.
              </p>
            </div>
            <Button asChild>
              <Link href={`/requisitions/payout?submissionId=${id}`}>Record payout</Link>
            </Button>
          </CardContent>
        </Card>
      )}
      {submission.payout && (
        <Card>
          <CardHeader>
            <CardTitle>Payout</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-gray-600">Method:</span>
              <span className="font-medium">{submission.payout.method}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Payee:</span>
              <span>{submission.payout.payeeName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Paid At:</span>
              <span>{new Date(submission.payout.paidAt).toLocaleString()}</span>
            </div>
            {submission.payout.mpesaReference && (
              <div className="flex justify-between">
                <span className="text-gray-600">M-Pesa Reference:</span>
                <span>{submission.payout.mpesaReference}</span>
              </div>
            )}
            {submission.payout.chequeNumber && (
              <div className="flex justify-between">
                <span className="text-gray-600">Cheque Number:</span>
                <span>{submission.payout.chequeNumber}</span>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Activity Log (setup-change rows filtered server-side for non finance/CEO/root) */}
      {submission.activity && submission.activity.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Activity</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {submission.activity.map((event: any) => (
              <div key={event.id ?? `${event.createdAt}-${event.toState}`} className="flex gap-3 text-sm">
                <div className="text-gray-500 whitespace-nowrap">
                  {new Date(event.createdAt ?? event.timestamp).toLocaleString()}
                </div>
                <div className="flex-1">
                  <span className="font-medium">
                    {event.toState ?? event.action ?? event.entityType}
                  </span>
                  {event.reason && <span className="text-gray-600"> — {event.reason}</span>}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
