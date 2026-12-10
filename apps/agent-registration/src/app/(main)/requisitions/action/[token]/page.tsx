'use client'

import { useState, useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'
import { getRequisitionActionToken, confirmRequisitionAction } from '@/lib/api'
import { AlertCircle, CheckCircle, XCircle } from 'lucide-react'

type LineDecision = 'APPROVED' | 'DECLINED' | null

interface LineState {
  lineId: string
  decision: LineDecision
  declineNote: string
}

/** Email Approve/Decline confirm page (US6). GET is no-op; decisions only apply on confirm POST. */
export default function RequisitionActionTokenPage() {
  const params = useParams()
  const router = useRouter()
  const token = typeof params?.token === 'string' ? params.token : ''

  const [loading, setLoading] = useState(true)
  const [confirming, setConfirming] = useState(false)
  const [tokenData, setTokenData] = useState<any>(null)
  const [lineStates, setLineStates] = useState<Record<string, LineState>>({})
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!token) return
    void loadActionToken()
  }, [token])

  async function loadActionToken() {
    setLoading(true)
    try {
      const data = await getRequisitionActionToken(token)
      setTokenData(data)

      // Initialize line states with pre-selected action from token
      const states: Record<string, LineState> = {}
      ;((data as any).undecidedLines || []).forEach((line: any) => {
        states[line.id] = {
          lineId: line.id,
          decision: (data as any).action === 'APPROVE' ? 'APPROVED' : 'DECLINED',
          declineNote: '',
        }
      })
      setLineStates(states)
    } catch (err: any) {
      console.error('Failed to load action token:', err)
      setError(err?.message || 'Failed to load action details')
      toast.error('Failed to load action details')
    } finally {
      setLoading(false)
    }
  }

  function handleLineDecisionChange(lineId: string, decision: LineDecision) {
    setLineStates((prev) => ({
      ...prev,
      [lineId]: {
        ...prev[lineId],
        decision,
        declineNote: decision === 'DECLINED' ? prev[lineId].declineNote : '',
      },
    }))
  }

  function handleDeclineNoteChange(lineId: string, note: string) {
    setLineStates((prev) => ({
      ...prev,
      [lineId]: {
        ...prev[lineId],
        declineNote: note,
      },
    }))
  }

  async function handleConfirm() {
    // Validate decline notes
    const decisions = Object.values(lineStates)
    for (const decision of decisions) {
      if (decision.decision === 'DECLINED' && !decision.declineNote.trim()) {
        toast.error('Decline note required for all declined lines')
        return
      }
    }

    setConfirming(true)
    try {
      await confirmRequisitionAction(
        token,
        decisions
          .filter((d) => d.decision !== null)
          .map((d) => ({
            lineId: d.lineId,
            decision: d.decision as 'APPROVED' | 'DECLINED',
            declineNote: d.decision === 'DECLINED' ? d.declineNote : undefined,
          })),
      )

      toast.success('Decisions confirmed')
      router.push('/requisitions')
    } catch (err: any) {
      console.error('Failed to confirm action:', err)
      toast.error(err?.message || 'Failed to confirm decisions')
    } finally {
      setConfirming(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <h2 className="text-xl font-semibold text-gray-900">Confirm decision</h2>
        <div className="rounded-md border bg-white p-6 text-center text-gray-500">
          Loading action details...
        </div>
      </div>
    )
  }

  if (error || !tokenData) {
    return (
      <div className="space-y-4">
        <h2 className="text-xl font-semibold text-gray-900">Cannot action</h2>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-start gap-3 text-amber-700">
              <AlertCircle className="h-5 w-5 mt-0.5" />
              <div>
                <p className="font-medium">This submission cannot be actioned</p>
                <p className="text-sm mt-1">
                  {error || 'The link may have already been used, the submission withdrawn, or the token expired.'}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Button asChild variant="outline">
          <Link href="/requisitions">Back to requisitions</Link>
        </Button>
      </div>
    )
  }

  const submission = (tokenData as any).submission
  const undecidedLines = (tokenData as any).undecidedLines || []
  const actionType = (tokenData as any).action

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-gray-900">Confirm decision</h2>
        <p className="text-sm text-gray-600 mt-1">
          Review the submission and confirm your decisions. Nothing is saved until you press Confirm.
        </p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg">
              {submission.shortNumber} — {submission.type}
            </CardTitle>
            <Badge variant={actionType === 'APPROVE' ? 'default' : 'destructive'}>
              Pre-selected: {actionType}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <span className="text-gray-600">Author:</span> {submission.authorName}
            </div>
            <div>
              <span className="text-gray-600">Submitted:</span>{' '}
              {new Date(submission.submittedAt).toLocaleDateString()}
            </div>
            {submission.neededByDate && (
              <div>
                <span className="text-gray-600">Needed by:</span>{' '}
                {new Date(submission.neededByDate).toLocaleDateString()}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="space-y-4">
        <h3 className="font-semibold text-gray-900">Undecided lines</h3>

        {undecidedLines.map((line: any) => {
          const lineState = lineStates[line.id]
          if (!lineState) return null

          return (
            <Card key={line.id}>
              <CardContent className="pt-6 space-y-4">
                <div className="space-y-2">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <p className="font-medium">
                        KES {line.amountKes.toLocaleString()} — {line.purposeName}
                      </p>
                      <p className="text-sm text-gray-600 mt-1">{line.description}</p>
                      <p className="text-xs text-gray-500 mt-1">
                        Scheme: {line.schemeName}
                        {line.schemeInactiveAtSubmit && (
                          <Badge variant="secondary" className="ml-2">
                            Inactive at submit
                          </Badge>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-3 pt-4 border-t">
                    <Label>Your decision</Label>
                    <RadioGroup
                      value={lineState.decision || ''}
                      onValueChange={(v) => handleLineDecisionChange(line.id, v as LineDecision)}
                    >
                      <div className="flex gap-4">
                        <div className="flex items-center gap-2">
                          <RadioGroupItem value="APPROVED" id={`approve-${line.id}`} />
                          <Label htmlFor={`approve-${line.id}`} className="font-normal cursor-pointer flex items-center gap-1">
                            <CheckCircle className="h-4 w-4 text-green-600" />
                            Approve
                          </Label>
                        </div>
                        <div className="flex items-center gap-2">
                          <RadioGroupItem value="DECLINED" id={`decline-${line.id}`} />
                          <Label htmlFor={`decline-${line.id}`} className="font-normal cursor-pointer flex items-center gap-1">
                            <XCircle className="h-4 w-4 text-red-600" />
                            Decline
                          </Label>
                        </div>
                      </div>
                    </RadioGroup>

                    {lineState.decision === 'DECLINED' && (
                      <div className="space-y-2">
                        <Label htmlFor={`note-${line.id}`}>Decline note (required)</Label>
                        <Textarea
                          id={`note-${line.id}`}
                          placeholder="Explain why this line is declined"
                          value={lineState.declineNote}
                          onChange={(e) => handleDeclineNoteChange(line.id, e.target.value)}
                          rows={3}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      <div className="flex gap-3 pt-4">
        <Button onClick={handleConfirm} disabled={confirming} size="lg">
          {confirming ? 'Confirming...' : 'Confirm decisions'}
        </Button>
        <Button asChild variant="outline" size="lg">
          <Link href="/requisitions">Cancel</Link>
        </Button>
      </div>

      <div className="text-xs text-gray-500 pt-2">
        <AlertCircle className="inline h-3 w-3 mr-1" />
        Nothing is saved until you press Confirm. You can change individual lines before confirming.
      </div>
    </div>
  )
}