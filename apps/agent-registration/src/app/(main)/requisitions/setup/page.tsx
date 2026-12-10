'use client'

import { useState, useEffect, useMemo } from 'react'
import { useAuth } from '@/hooks/useAuth'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from 'sonner'
import {
  getRequisitionSetup,
  updateRequisitionSetup,
  listRequisitionApproverCandidates,
  type RequisitionApproverCandidate,
} from '@/lib/api'
import { ROLES } from '@/lib/supabase'

const NONE = '__none__'

interface SetupActivityEvent {
  id: string
  entityType: string
  actorUserId: string
  fromState: string | null
  toState: string | null
  reason: string | null
  createdAt: string
  metadata?: Record<string, unknown> | null
}

interface SetupData {
  id: number
  financeStandInUserId: string | null
  ceoOwnFirstApproverUserId: string | null
  financeOwnSecondApproverUserId: string | null
  ceoUnavailable: boolean
  ceoUnavailableFrom: string | null
  ceoUnavailableTo: string | null
  smsNudgeEnabled: boolean
  updatedBy: string
  createdAt: string
  updatedAt: string
  setupActivity?: SetupActivityEvent[]
}

function toSelectValue(userId: string): string {
  return userId || NONE
}

function fromSelectValue(value: string): string {
  return value === NONE ? '' : value
}

function candidateLabel(c: RequisitionApproverCandidate): string {
  const name = c.displayName?.trim()
  if (name) return name
  return c.phoneNumber ?? c.userId
}

export default function RequisitionsSetupPage() {
  const { isFinance, isCeo, isSetupAdmin, isFinanceStandIn } = useAuth()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [setup, setSetup] = useState<SetupData | null>(null)
  const [candidates, setCandidates] = useState<RequisitionApproverCandidate[]>([])
  const canViewSetupActivity = isFinance || isCeo || isSetupAdmin

  const [financeStandInUserId, setFinanceStandInUserId] = useState('')
  const [ceoOwnFirstApproverUserId, setCeoOwnFirstApproverUserId] = useState('')
  const [financeOwnSecondApproverUserId, setFinanceOwnSecondApproverUserId] = useState('')
  const [ceoUnavailable, setCeoUnavailable] = useState(false)
  const [ceoUnavailableFrom, setCeoUnavailableFrom] = useState('')
  const [ceoUnavailableTo, setCeoUnavailableTo] = useState('')
  const [smsNudgeEnabled, setSmsNudgeEnabled] = useState(false)

  const isStandIn = isFinanceStandIn && !isFinance

  useEffect(() => {
    void loadPage()
  }, [])

  async function loadPage() {
    setLoading(true)
    try {
      const [setupRaw, candidateList] = await Promise.all([
        getRequisitionSetup(),
        listRequisitionApproverCandidates(),
      ])
      const data = setupRaw as SetupData
      setSetup(data)
      setCandidates(candidateList)

      setFinanceStandInUserId(data.financeStandInUserId ?? '')
      setCeoOwnFirstApproverUserId(data.ceoOwnFirstApproverUserId ?? '')
      setFinanceOwnSecondApproverUserId(data.financeOwnSecondApproverUserId ?? '')
      setCeoUnavailable(data.ceoUnavailable)
      setCeoUnavailableFrom(
        data.ceoUnavailableFrom ? new Date(data.ceoUnavailableFrom).toISOString().split('T')[0] : '',
      )
      setCeoUnavailableTo(
        data.ceoUnavailableTo ? new Date(data.ceoUnavailableTo).toISOString().split('T')[0] : '',
      )
      setSmsNudgeEnabled(data.smsNudgeEnabled)
    } catch (error) {
      console.error('Failed to load setup:', error)
      toast.error('Failed to load approval setup')
    } finally {
      setLoading(false)
    }
  }

  // Stand-in cannot be CEO or finance (FR-017)
  const standInOptions = useMemo(
    () =>
      candidates.filter(
        (c) => !c.roles.includes(ROLES.FINANCE) && !c.roles.includes(ROLES.CEO),
      ),
    [candidates],
  )

  // CEO-own first approver: not finance, not the CEO (no self-approval)
  const ceoOwnFirstApproverOptions = useMemo(
    () =>
      candidates.filter(
        (c) => !c.roles.includes(ROLES.FINANCE) && !c.roles.includes(ROLES.CEO),
      ),
    [candidates],
  )

  // Finance-own second approver: not finance, not CEO (CEO already does first approval)
  const financeOwnSecondApproverOptions = useMemo(
    () =>
      candidates.filter(
        (c) => !c.roles.includes(ROLES.FINANCE) && !c.roles.includes(ROLES.CEO),
      ),
    [candidates],
  )

  async function handleSave() {
    setSaving(true)
    try {
      const payload: Record<string, unknown> = {}

      if (isStandIn && !isFinance) {
        payload.ceoUnavailable = ceoUnavailable
        payload.ceoUnavailableFrom = ceoUnavailableFrom || null
        payload.ceoUnavailableTo = ceoUnavailableTo || null
      } else {
        payload.financeStandInUserId = financeStandInUserId || null
        payload.ceoOwnFirstApproverUserId = ceoOwnFirstApproverUserId || null
        payload.financeOwnSecondApproverUserId = financeOwnSecondApproverUserId || null
        payload.ceoUnavailable = ceoUnavailable
        payload.ceoUnavailableFrom = ceoUnavailableFrom || null
        payload.ceoUnavailableTo = ceoUnavailableTo || null
        payload.smsNudgeEnabled = smsNudgeEnabled
      }

      await updateRequisitionSetup(payload)
      toast.success('Approval setup updated')
      await loadPage()
    } catch (error) {
      console.error('Failed to update setup:', error)
      toast.error('Failed to update setup')
    } finally {
      setSaving(false)
    }
  }

  if (!isFinance && !isCeo && !isStandIn) {
    return (
      <div className="rounded-md border bg-white p-6 text-center space-y-3">
        <p className="text-gray-700">Approval setup is limited to finance (and CEO view where allowed).</p>
        <Button asChild variant="outline">
          <Link href="/requisitions">Back</Link>
        </Button>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <h2 className="text-xl font-semibold text-gray-900">Approval setup</h2>
        <div className="rounded-md border bg-white p-6 text-center text-gray-500">Loading setup...</div>
      </div>
    )
  }

  const canEditAll = isFinance && !isStandIn

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-gray-900">Approval setup</h2>
        <p className="text-sm text-gray-600 mt-1">
          {canEditAll
            ? 'Configure approval routing and notification settings'
            : 'Stand-in can change CEO unavailability only'}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>CEO Unavailability</CardTitle>
          <CardDescription>
            When CEO is unavailable, staff must name their own first approver on new submissions
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center space-x-2">
            <Switch
              id="ceo-unavailable"
              checked={ceoUnavailable}
              onCheckedChange={setCeoUnavailable}
            />
            <Label htmlFor="ceo-unavailable">CEO currently unavailable</Label>
          </div>

          {ceoUnavailable && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="ceo-from">Unavailable from</Label>
                <Input
                  id="ceo-from"
                  type="date"
                  value={ceoUnavailableFrom}
                  onChange={(e) => setCeoUnavailableFrom(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ceo-to">Unavailable to</Label>
                <Input
                  id="ceo-to"
                  type="date"
                  value={ceoUnavailableTo}
                  onChange={(e) => setCeoUnavailableTo(e.target.value)}
                />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {canEditAll && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Approver Setup</CardTitle>
              <CardDescription>
                Configure stand-in and special approvers for CEO/finance own requests
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="finance-standin">Finance stand-in</Label>
                <Select
                  value={toSelectValue(financeStandInUserId)}
                  onValueChange={(v) => setFinanceStandInUserId(fromSelectValue(v))}
                >
                  <SelectTrigger id="finance-standin" className="w-full">
                    <SelectValue placeholder="Select stand-in" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>None</SelectItem>
                    {standInOptions.map((c) => (
                      <SelectItem key={c.userId} value={c.userId}>
                        {candidateLabel(c)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-gray-500">
                  Cannot be CEO or finance. Stand-in can approve but not record payouts or change full setup.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="ceo-own">CEO own request first approver</Label>
                <Select
                  value={toSelectValue(ceoOwnFirstApproverUserId)}
                  onValueChange={(v) => setCeoOwnFirstApproverUserId(fromSelectValue(v))}
                >
                  <SelectTrigger id="ceo-own" className="w-full">
                    <SelectValue placeholder="Select first approver" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>None</SelectItem>
                    {ceoOwnFirstApproverOptions.map((c) => (
                      <SelectItem key={c.userId} value={c.userId}>
                        {candidateLabel(c)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-gray-500">
                  Who approves when CEO submits (not the CEO, not finance)
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="finance-own">Finance own request second approver</Label>
                <Select
                  value={toSelectValue(financeOwnSecondApproverUserId)}
                  onValueChange={(v) => setFinanceOwnSecondApproverUserId(fromSelectValue(v))}
                >
                  <SelectTrigger id="finance-own" className="w-full">
                    <SelectValue placeholder="Select second approver" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>None</SelectItem>
                    {financeOwnSecondApproverOptions.map((c) => (
                      <SelectItem key={c.userId} value={c.userId}>
                        {candidateLabel(c)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-gray-500">
                  After CEO first approval on finance’s request (not the CEO, not finance)
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Notification Settings</CardTitle>
              <CardDescription>Configure email and SMS notifications</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-center space-x-2">
                <Switch
                  id="sms-nudge"
                  checked={smsNudgeEnabled}
                  onCheckedChange={setSmsNudgeEnabled}
                />
                <Label htmlFor="sms-nudge">Enable SMS nudges (default off)</Label>
              </div>
              <p className="text-xs text-gray-500 mt-2">
                When enabled, nudges include SMS in addition to email and in-portal notes
              </p>
            </CardContent>
          </Card>
        </>
      )}

      <div className="flex gap-3">
        <Button onClick={handleSave} disabled={saving}>
          {saving ? 'Saving...' : 'Save changes'}
        </Button>
        <Button asChild variant="outline">
          <Link href="/requisitions">Cancel</Link>
        </Button>
      </div>

      {setup && (
        <div className="text-xs text-gray-500">
          Last updated {new Date(setup.updatedAt).toLocaleString()} by{' '}
          {setup.updatedBy}
        </div>
      )}

      {canViewSetupActivity && setup?.setupActivity && setup.setupActivity.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Setup change history</CardTitle>
            <CardDescription>Visible to finance, CEO, and root only</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {setup.setupActivity.map((event) => (
              <div key={event.id} className="flex gap-3 text-sm border-b border-gray-100 pb-2 last:border-0">
                <div className="text-gray-500 whitespace-nowrap">
                  {new Date(event.createdAt).toLocaleString()}
                </div>
                <div className="flex-1">
                  <span className="font-medium">{event.toState ?? event.entityType}</span>
                  {event.reason && <span className="text-gray-600"> — {event.reason}</span>}
                  <div className="text-xs text-gray-500 mt-0.5">by {event.actorUserId}</div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
