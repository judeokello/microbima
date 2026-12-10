'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { toast } from 'sonner'
import { listRequisitions, recordRequisitionPayout } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { DollarSign } from 'lucide-react'

type PayoutMethod = 'MPESA' | 'CHEQUE'

/** datetime-local value in the user's local timezone (not UTC). */
function toLocalDatetimeInputValue(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export default function PayoutPage() {
  const { isFinance } = useAuth()
  const router = useRouter()
  const searchParams = useSearchParams()
  const focusSubmissionId = searchParams.get('submissionId')

  const [loading, setLoading] = useState(true)
  const [submissions, setSubmissions] = useState<any[]>([])
  const [selectedSubmission, setSelectedSubmission] = useState<any>(null)
  const [showPayoutDialog, setShowPayoutDialog] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  // Form state
  const [payoutMethod, setPayoutMethod] = useState<PayoutMethod>('MPESA')
  const [payeeName, setPayeeName] = useState('')
  const [paidAt, setPaidAt] = useState('')
  const [mpesaReference, setMpesaReference] = useState('')
  const [mpesaPhone, setMpesaPhone] = useState('')
  const [chequeNumber, setChequeNumber] = useState('')
  const [chequeDate, setChequeDate] = useState('')

  useEffect(() => {
    if (!isFinance) return
    void loadReadyToPay()
  }, [isFinance])

  const loadReadyToPay = async () => {
    try {
      setLoading(true)
      const response = (await listRequisitions({
        page: 1,
        pageSize: 15,
        list: 'ready_to_pay',
      })) as any

      const rows = response.data || []
      setSubmissions(rows)

      if (focusSubmissionId) {
        const match = rows.find((row: any) => row.id === focusSubmissionId)
        if (match) {
          handleOpenPayoutDialog(match)
        }
      }
    } catch (err) {
      console.error('Failed to load ready to pay:', err)
      toast.error('Failed to load ready to pay submissions')
    } finally {
      setLoading(false)
    }
  }

  const handleOpenPayoutDialog = (submission: any) => {
    setSelectedSubmission(submission)
    setShowPayoutDialog(true)
    // Reset form
    setPayoutMethod('MPESA')
    setPayeeName('')
    setPaidAt(toLocalDatetimeInputValue())
    setMpesaReference('')
    setMpesaPhone('')
    setChequeNumber('')
    setChequeDate('')
  }

  const handleSubmitPayout = async () => {
    if (!selectedSubmission) return

    // Validation
    if (!payeeName.trim()) {
      toast.error('Payee name is required')
      return
    }

    if (!paidAt) {
      toast.error('Paid date/time is required')
      return
    }

    if (payoutMethod === 'MPESA') {
      if (!mpesaReference.trim()) {
        toast.error('M-Pesa reference is required')
        return
      }
      if (!mpesaPhone.trim()) {
        toast.error('M-Pesa phone is required')
        return
      }
    } else if (payoutMethod === 'CHEQUE') {
      if (!chequeNumber.trim()) {
        toast.error('Cheque number is required')
        return
      }
      if (!chequeDate) {
        toast.error('Cheque date is required')
        return
      }
    }

    try {
      setSubmitting(true)

      const payoutData: any = {
        method: payoutMethod,
        payeeName: payeeName.trim(),
        paidAt: new Date(paidAt).toISOString(),
      }

      if (payoutMethod === 'MPESA') {
        payoutData.mpesaReference = mpesaReference.trim()
        payoutData.mpesaPhone = mpesaPhone.trim()
      } else {
        payoutData.chequeNumber = chequeNumber.trim()
        payoutData.chequeDate = new Date(chequeDate).toISOString()
      }

      await recordRequisitionPayout(selectedSubmission.id, payoutData)

      toast.success(`Payout recorded successfully for ${selectedSubmission.shortNumber}`)

      setShowPayoutDialog(false)
      const paidId = selectedSubmission.id as string
      setSelectedSubmission(null)
      router.push(`/requisitions/${paidId}`)
    } catch (err) {
      console.error('Failed to record payout:', err)
      toast.error('Failed to record payout')
    } finally {
      setSubmitting(false)
    }
  }

  if (!isFinance) {
    return (
      <div className="rounded-md border bg-white p-6 text-center space-y-3">
        <p className="text-gray-700">
          Recording payout details requires the finance role. Stand-in can approve but cannot
          enter payment details.
        </p>
        <Button asChild variant="outline">
          <Link href="/requisitions">Back to lists</Link>
        </Button>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-semibold text-gray-900">Ready to Pay</h2>
          <Button asChild variant="outline" size="sm">
            <Link href="/requisitions">Back</Link>
          </Button>
        </div>
        <div className="rounded-md border bg-white p-6 text-center text-gray-500">Loading...</div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-gray-900">Ready to Pay</h2>
          <p className="text-sm text-gray-600">
            {submissions.length} submission{submissions.length !== 1 ? 's' : ''} ready for payout
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/requisitions">Back</Link>
        </Button>
      </div>

      {submissions.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-gray-500">
            No submissions ready for payout
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {submissions.map((sub) => (
            <Card key={sub.id} className="border-green-200">
              <CardContent className="pt-6">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-2">
                      <h3 className="font-semibold text-lg">{sub.shortNumber || 'Draft'}</h3>
                      <Badge variant="outline">{sub.type}</Badge>
                      {sub.hasInactiveScheme && (
                        <Badge variant="outline" className="border-amber-500 text-amber-700">
                          Inactive Scheme
                        </Badge>
                      )}
                    </div>
                    <p className="text-sm text-gray-600">
                      Total amount: <span className="font-semibold">KES {sub.totalAmountKes.toLocaleString()}</span>
                    </p>
                    {sub.submittedAt && (
                      <p className="text-xs text-gray-500 mt-1">
                        Submitted: {new Date(sub.submittedAt).toLocaleDateString()}
                      </p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Button asChild variant="outline" size="sm">
                      <Link href={`/requisitions/${sub.id}`}>View</Link>
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => handleOpenPayoutDialog(sub)}
                      className="bg-green-600 hover:bg-green-700"
                    >
                      <DollarSign className="h-4 w-4 mr-1" />
                      Record Payout
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Payout Dialog */}
      <Dialog open={showPayoutDialog} onOpenChange={setShowPayoutDialog}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Record Payout</DialogTitle>
            <DialogDescription>
              Record payout for {selectedSubmission?.shortNumber} (KES{' '}
              {selectedSubmission?.totalAmountKes.toLocaleString()})
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            {/* Payout Method */}
            <div className="space-y-2">
              <Label>Payment Method</Label>
              <RadioGroup value={payoutMethod} onValueChange={(v) => setPayoutMethod(v as PayoutMethod)}>
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="MPESA" id="mpesa" />
                  <Label htmlFor="mpesa" className="font-normal cursor-pointer">
                    M-Pesa
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="CHEQUE" id="cheque" />
                  <Label htmlFor="cheque" className="font-normal cursor-pointer">
                    Cheque
                  </Label>
                </div>
              </RadioGroup>
            </div>

            {/* Payee Name */}
            <div className="space-y-2">
              <Label htmlFor="payee">Payee Name *</Label>
              <Input
                id="payee"
                value={payeeName}
                onChange={(e) => setPayeeName(e.target.value)}
                placeholder="Enter payee name"
              />
            </div>

            {/* Paid At */}
            <div className="space-y-2">
              <Label htmlFor="paidAt">Paid Date & Time *</Label>
              <Input
                id="paidAt"
                type="datetime-local"
                value={paidAt}
                onChange={(e) => setPaidAt(e.target.value)}
              />
            </div>

            {/* M-Pesa Fields */}
            {payoutMethod === 'MPESA' && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="mpesaRef">M-Pesa Reference *</Label>
                  <Input
                    id="mpesaRef"
                    value={mpesaReference}
                    onChange={(e) => setMpesaReference(e.target.value)}
                    placeholder="e.g. ABC123XYZ"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mpesaPhone">M-Pesa Phone *</Label>
                  <Input
                    id="mpesaPhone"
                    value={mpesaPhone}
                    onChange={(e) => setMpesaPhone(e.target.value)}
                    placeholder="e.g. 254712345678"
                  />
                </div>
              </>
            )}

            {/* Cheque Fields */}
            {payoutMethod === 'CHEQUE' && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="chequeNum">Cheque Number *</Label>
                  <Input
                    id="chequeNum"
                    value={chequeNumber}
                    onChange={(e) => setChequeNumber(e.target.value)}
                    placeholder="e.g. CHQ-001"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="chequeDate">Cheque Date *</Label>
                  <Input
                    id="chequeDate"
                    type="date"
                    value={chequeDate}
                    onChange={(e) => setChequeDate(e.target.value)}
                  />
                </div>
              </>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowPayoutDialog(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button onClick={handleSubmitPayout} disabled={submitting}>
              {submitting ? 'Recording...' : 'Record Payout'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
