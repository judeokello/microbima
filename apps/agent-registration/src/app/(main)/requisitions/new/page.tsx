'use client'

import { useState, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { toast } from 'sonner'
import {
  listSchemesForPicker,
  listRequisitionPurposes,
  createRequisitionPurpose,
  createRequisitionDraft,
  updateRequisitionDraft,
  getRequisition,
  submitRequisition,
  uploadRequisitionFile,
  listRequisitionApproverCandidates,
  getRequisitionAccessContext,
  type Scheme,
  type RequisitionApproverCandidate,
} from '@/lib/api'
import { ROLES } from '@/lib/supabase'
import { TrashIcon, PlusIcon, AlertCircle } from 'lucide-react'

interface RequisitionLine {
  id: string
  amountKes: string
  purposeId: string
  description: string
  schemeId: string
}

interface Purpose {
  id: string
  name: string
}

interface FileUpload {
  id: string
  file: File
  uploading: boolean
  uploaded: boolean
}

export default function NewRequisitionPage() {
  const { isRequisition } = useAuth()
  const router = useRouter()
  const searchParams = useSearchParams()
  const draftId = searchParams.get('draftId')

  const [type, setType] = useState<'REQUISITION' | 'REIMBURSEMENT'>('REQUISITION')
  const [neededByDate, setNeededByDate] = useState('')
  const [namedFirstApproverId, setNamedFirstApproverId] = useState('')
  const [ceoUnavailable, setCeoUnavailable] = useState(false)
  const [lines, setLines] = useState<RequisitionLine[]>([
    { id: crypto.randomUUID(), amountKes: '', purposeId: '', description: '', schemeId: '' },
  ])
  const [files, setFiles] = useState<FileUpload[]>([])
  const [schemes, setSchemes] = useState<Scheme[]>([])
  const [purposes, setPurposes] = useState<Purpose[]>([])
  const [approverCandidates, setApproverCandidates] = useState<RequisitionApproverCandidate[]>([])
  const [loadingSchemes, setLoadingSchemes] = useState(false)
  const [loadingPurposes, setLoadingPurposes] = useState(false)
  const [loadingDraft, setLoadingDraft] = useState(!!draftId)
  const [saving, setSaving] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  // Purpose dialog state
  const [purposeDialogOpen, setPurposeDialogOpen] = useState(false)
  const [newPurposeName, setNewPurposeName] = useState('')
  const [creatingPurpose, setCreatingPurpose] = useState(false)

  useEffect(() => {
    void loadSchemes()
    void loadPurposes()
    void loadApproverCandidates()
    void checkCeoAvailability()
  }, [])

  useEffect(() => {
    if (!draftId) {
      setLoadingDraft(false)
      return
    }

    const loadDraft = async () => {
      setLoadingDraft(true)
      try {
        const response = (await getRequisition(draftId)) as { data: any }
        const draft = response.data
        if (!draft || draft.status !== 'DRAFT') {
          toast.error('Only draft submissions can be edited here')
          router.push(draftId ? `/requisitions/${draftId}` : '/requisitions')
          return
        }

        setType(draft.type === 'REIMBURSEMENT' ? 'REIMBURSEMENT' : 'REQUISITION')
        setNeededByDate(
          draft.neededByDate
            ? String(draft.neededByDate).slice(0, 10)
            : '',
        )
        setLines(
          (draft.lines ?? []).map((line: any) => ({
            id: line.id || crypto.randomUUID(),
            amountKes: String(line.amountKes ?? ''),
            purposeId: line.purposeId ?? '',
            description: line.description ?? '',
            schemeId: line.schemeId != null ? String(line.schemeId) : '',
          })),
        )
        if (draft.namedFirstApproverId) {
          setNamedFirstApproverId(draft.namedFirstApproverId)
        }
      } catch (error) {
        console.error('Failed to load draft:', error)
        toast.error('Failed to load draft for editing')
        router.push('/requisitions')
      } finally {
        setLoadingDraft(false)
      }
    }

    void loadDraft()
  }, [draftId, router])

  async function checkCeoAvailability() {
    try {
      const ctx = await getRequisitionAccessContext()
      setCeoUnavailable(ctx.ceoUnavailable)
    } catch (error) {
      console.error('Failed to check CEO availability:', error)
    }
  }

  async function loadSchemes() {
    setLoadingSchemes(true)
    try {
      const data = await listSchemesForPicker()
      setSchemes(data)
    } catch (error) {
      console.error('Failed to load schemes:', error)
      toast.error('Failed to load schemes')
    } finally {
      setLoadingSchemes(false)
    }
  }

  async function loadPurposes() {
    setLoadingPurposes(true)
    try {
      const response = (await listRequisitionPurposes()) as { data: Purpose[] }
      setPurposes(response.data ?? [])
    } catch (error) {
      console.error('Failed to load purposes:', error)
      toast.error('Failed to load purposes')
    } finally {
      setLoadingPurposes(false)
    }
  }

  async function loadApproverCandidates() {
    try {
      const data = await listRequisitionApproverCandidates()
      setApproverCandidates(data)
    } catch (error) {
      console.error('Failed to load approver candidates:', error)
    }
  }

  async function handleCreatePurpose() {
    if (!newPurposeName.trim()) {
      toast.error('Purpose name is required')
      return
    }
    setCreatingPurpose(true)
    try {
      await createRequisitionPurpose(newPurposeName.trim())
      toast.success('Purpose created')
      setNewPurposeName('')
      setPurposeDialogOpen(false)
      await loadPurposes()
    } catch (error) {
      console.error('Failed to create purpose:', error)
      toast.error('Failed to create purpose')
    } finally {
      setCreatingPurpose(false)
    }
  }

  function addLine() {
    if (lines.length >= 20) {
      toast.error('Maximum 20 lines allowed')
      return
    }
    setLines([
      ...lines,
      { id: crypto.randomUUID(), amountKes: '', purposeId: '', description: '', schemeId: '' },
    ])
  }

  function removeLine(id: string) {
    if (lines.length === 1) {
      toast.error('At least one line is required')
      return
    }
    setLines(lines.filter((line) => line.id !== id))
  }

  function updateLine(id: string, field: keyof RequisitionLine, value: string) {
    setLines(lines.map((line) => (line.id === id ? { ...line, [field]: value } : line)))
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const selectedFiles = Array.from(e.target.files ?? [])
    if (files.length + selectedFiles.length > 10) {
      toast.error('Maximum 10 files allowed')
      return
    }

    const newFiles: FileUpload[] = selectedFiles.map((file) => ({
      id: crypto.randomUUID(),
      file,
      uploading: false,
      uploaded: false,
    }))

    setFiles([...files, ...newFiles])
  }

  function removeFile(id: string) {
    setFiles(files.filter((f) => f.id !== id))
  }

  function buildLinePayload() {
    return lines.map((line) => ({
      amountKes: parseInt(line.amountKes, 10),
      purposeId: line.purposeId,
      description: line.description,
      schemeId: parseInt(line.schemeId, 10),
    }))
  }

  function validateLines(): boolean {
    if (lines.length === 0) {
      toast.error('At least one line is required')
      return false
    }

    for (const line of lines) {
      if (!line.amountKes || !line.purposeId || !line.description || !line.schemeId) {
        toast.error('All line fields are required')
        return false
      }
      const amount = parseInt(line.amountKes, 10)
      if (isNaN(amount) || amount <= 0) {
        toast.error('Amount must be a positive whole number')
        return false
      }
    }
    return true
  }

  async function persistDraft(): Promise<string> {
    const linesPayload = buildLinePayload()
    // PATCH forbids `type`; create requires it
    if (draftId) {
      await updateRequisitionDraft(draftId, {
        neededByDate: neededByDate || undefined,
        lines: linesPayload,
      })
      return draftId
    }
    const response = (await createRequisitionDraft({
      type,
      neededByDate: neededByDate || undefined,
      lines: linesPayload,
    })) as { data: { id: string } }
    return response.data.id
  }

  async function uploadPendingFiles(submissionId: string): Promise<boolean> {
    if (files.length === 0) return true

    let allOk = true
    for (const fileUpload of files) {
      if (!fileUpload.uploaded) {
        fileUpload.uploading = true
        setFiles([...files])
        try {
          await uploadRequisitionFile(submissionId, fileUpload.file)
          fileUpload.uploaded = true
        } catch (error) {
          console.error('File upload error:', error)
          toast.error(`Failed to upload ${fileUpload.file.name}`)
          allOk = false
        } finally {
          fileUpload.uploading = false
        }
      }
    }
    setFiles([...files])
    return allOk
  }

  async function handleSaveDraft() {
    if (!validateLines()) return

    setSaving(true)
    try {
      const submissionId = await persistDraft()
      await uploadPendingFiles(submissionId)
      toast.success('Draft saved')
      router.push(`/requisitions/${submissionId}`)
    } catch (error) {
      console.error('Save draft error:', error)
      toast.error('Failed to save draft')
    } finally {
      setSaving(false)
    }
  }

  async function handleSubmit() {
    if (!validateLines()) return

    if (type === 'REIMBURSEMENT' && files.length === 0) {
      toast.error('Reimbursement requires at least one file before submission')
      return
    }

    setSubmitting(true)
    try {
      const submissionId = await persistDraft()
      const uploadsOk = await uploadPendingFiles(submissionId)
      if (!uploadsOk) {
        return
      }

      const submitPayload: Record<string, string> = {}
      if (ceoUnavailable && namedFirstApproverId) {
        submitPayload.namedFirstApproverUserId = namedFirstApproverId
      }
      await submitRequisition(submissionId, submitPayload)

      toast.success('Requisition submitted')
      router.push(`/requisitions/${submissionId}`)
    } catch (error) {
      console.error('Submit error:', error)
      toast.error('Failed to submit requisition')
    } finally {
      setSubmitting(false)
    }
  }

  if (!isRequisition) {
    return (
      <div className="rounded-md border bg-white p-6 text-center space-y-3">
        <p className="text-gray-700">Creating a submission requires the requisition role.</p>
        <Button asChild variant="outline">
          <Link href="/requisitions">Back to lists</Link>
        </Button>
      </div>
    )
  }

  if (loadingDraft) {
    return (
      <div className="rounded-md border bg-white p-6 text-center text-gray-600">
        Loading draft...
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold text-gray-900">
          {draftId ? 'Edit draft' : 'New Requisition or Reimbursement'}
        </h2>
        <Button asChild variant="outline" size="sm">
          <Link href={draftId ? `/requisitions/${draftId}` : '/requisitions'}>Cancel</Link>
        </Button>
      </div>

      <div className="rounded-md border bg-white p-6 space-y-6">
        {/* Type Radio */}
        <div className="space-y-2">
          <Label>Type</Label>
          <RadioGroup
            value={type}
            onValueChange={(v) => setType(v as typeof type)}
            disabled={!!draftId}
          >
            <div className="flex items-center gap-6">
              <div className="flex items-center gap-2">
                <RadioGroupItem value="REQUISITION" id="type-requisition" disabled={!!draftId} />
                <Label htmlFor="type-requisition" className="font-normal cursor-pointer">
                  Requisition
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="REIMBURSEMENT" id="type-reimbursement" disabled={!!draftId} />
                <Label htmlFor="type-reimbursement" className="font-normal cursor-pointer">
                  Reimbursement
                </Label>
              </div>
            </div>
          </RadioGroup>
          {draftId ? (
            <p className="text-xs text-gray-500">Type cannot be changed after the draft is created.</p>
          ) : null}
        </div>

        {/* Needed By Date */}
        <div className="space-y-2">
          <Label htmlFor="neededByDate">Needed By (optional)</Label>
          <Input
            id="neededByDate"
            type="date"
            value={neededByDate}
            onChange={(e) => setNeededByDate(e.target.value)}
            className="max-w-xs"
          />
        </div>

        {/* Named approver when CEO unavailable */}
        {ceoUnavailable && (
          <div className="space-y-2 p-4 border border-amber-200 bg-amber-50 rounded-md">
            <div className="flex items-start gap-2">
              <AlertCircle className="h-5 w-5 text-amber-600 mt-0.5" />
              <div className="flex-1 space-y-2">
                <p className="text-sm font-medium text-amber-900">CEO currently unavailable</p>
                <p className="text-sm text-amber-700">
                  Please name your first approver (typically your line manager)
                </p>
                <div className="space-y-1">
                  <Label htmlFor="named-approver" className="text-amber-900">
                    First approver
                  </Label>
                  <Select value={namedFirstApproverId} onValueChange={setNamedFirstApproverId}>
                    <SelectTrigger id="named-approver" className="bg-white w-full">
                      <SelectValue placeholder="Select line manager / approver" />
                    </SelectTrigger>
                    <SelectContent>
                      {approverCandidates
                        .filter(
                          (c) =>
                            c.roles.includes(ROLES.REQUISITION) &&
                            !c.roles.includes(ROLES.FINANCE),
                        )
                        .map((c) => (
                          <SelectItem key={c.userId} value={c.userId}>
                            {c.displayName?.trim() || c.phoneNumber || c.userId}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Lines */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <Label>Lines (1–20)</Label>
            <Button type="button" size="sm" variant="outline" onClick={addLine}>
              <PlusIcon className="size-4" />
              Add Line
            </Button>
          </div>

          {lines.map((line, index) => {
            const scheme = schemes.find((s) => s.id === parseInt(line.schemeId, 10))
            return (
              <div key={line.id} className="border rounded-md p-4 space-y-3 bg-gray-50">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-gray-700">Line {index + 1}</span>
                  {lines.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => removeLine(line.id)}
                    >
                      <TrashIcon className="size-4 text-red-600" />
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor={`amount-${line.id}`}>Amount (KES)</Label>
                    <Input
                      id={`amount-${line.id}`}
                      type="number"
                      min="1"
                      step="1"
                      placeholder="0"
                      value={line.amountKes}
                      onChange={(e) => updateLine(line.id, 'amountKes', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor={`purpose-${line.id}`}>Purpose</Label>
                      <Dialog open={purposeDialogOpen} onOpenChange={setPurposeDialogOpen}>
                        <DialogTrigger asChild>
                          <Button type="button" size="sm" variant="ghost">
                            <PlusIcon className="size-3" />
                            New
                          </Button>
                        </DialogTrigger>
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>Add Purpose</DialogTitle>
                            <DialogDescription>
                              Create a new requisition purpose for future use.
                            </DialogDescription>
                          </DialogHeader>
                          <div className="space-y-4 py-4">
                            <div className="space-y-2">
                              <Label htmlFor="new-purpose-name">Purpose Name</Label>
                              <Input
                                id="new-purpose-name"
                                value={newPurposeName}
                                onChange={(e) => setNewPurposeName(e.target.value)}
                                placeholder="e.g., Office Supplies"
                              />
                            </div>
                          </div>
                          <DialogFooter>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => setPurposeDialogOpen(false)}
                              disabled={creatingPurpose}
                            >
                              Cancel
                            </Button>
                            <Button
                              type="button"
                              onClick={() => void handleCreatePurpose()}
                              disabled={creatingPurpose}
                            >
                              {creatingPurpose ? 'Creating...' : 'Create'}
                            </Button>
                          </DialogFooter>
                        </DialogContent>
                      </Dialog>
                    </div>
                    <Select
                      value={line.purposeId}
                      onValueChange={(v) => updateLine(line.id, 'purposeId', v)}
                      disabled={loadingPurposes}
                    >
                      <SelectTrigger id={`purpose-${line.id}`} className="w-full">
                        <SelectValue placeholder="Select purpose" />
                      </SelectTrigger>
                      <SelectContent>
                        {purposes.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor={`description-${line.id}`}>Description</Label>
                  <Textarea
                    id={`description-${line.id}`}
                    value={line.description}
                    onChange={(e) => updateLine(line.id, 'description', e.target.value)}
                    placeholder="Describe this line item"
                    rows={2}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor={`scheme-${line.id}`}>Scheme</Label>
                  <Select
                    value={line.schemeId}
                    onValueChange={(v) => updateLine(line.id, 'schemeId', v)}
                    disabled={loadingSchemes}
                  >
                    <SelectTrigger id={`scheme-${line.id}`} className="w-full">
                      <SelectValue placeholder="Select scheme" />
                    </SelectTrigger>
                    <SelectContent>
                      {schemes.map((s) => (
                        <SelectItem key={s.id} value={s.id.toString()}>
                          <div className="flex items-center gap-2">
                            {s.name}
                            {s.isActive === false && (
                              <Badge variant="outline" className="text-orange-600">
                                Inactive
                              </Badge>
                            )}
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {scheme && scheme.isActive === false && (
                    <p className="text-xs text-orange-600">
                      ⚠️ This scheme is inactive. It will be recorded at submission.
                    </p>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {/* File Upload */}
        <div className="space-y-3">
          <Label htmlFor="file-upload">
            Files (up to 10, max 10MB each)
            {type === 'REIMBURSEMENT' && (
              <span className="text-red-600 ml-1">* Required for reimbursement</span>
            )}
          </Label>
          <Input
            id="file-upload"
            type="file"
            multiple
            onChange={handleFileChange}
            accept=".pdf,.jpg,.jpeg,.png,.webp"
          />
          {files.length > 0 && (
            <div className="space-y-2">
              {files.map((fileUpload) => (
                <div
                  key={fileUpload.id}
                  className="flex items-center justify-between gap-2 text-sm border rounded px-3 py-2 bg-gray-50"
                >
                  <span className="truncate">
                    {fileUpload.file.name} ({Math.round(fileUpload.file.size / 1024)} KB)
                  </span>
                  <div className="flex items-center gap-2">
                    {fileUpload.uploading && <span className="text-blue-600">Uploading...</span>}
                    {fileUpload.uploaded && <span className="text-green-600">✓</span>}
                    {!fileUpload.uploading && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => removeFile(fileUpload.id)}
                      >
                        <TrashIcon className="size-4 text-red-600" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex gap-3 pt-4">
          <Button type="button" variant="outline" onClick={() => void handleSaveDraft()} disabled={saving || submitting}>
            {saving ? 'Saving...' : 'Save Draft'}
          </Button>
          <Button type="button" onClick={() => void handleSubmit()} disabled={saving || submitting}>
            {submitting ? 'Submitting...' : 'Submit'}
          </Button>
        </div>
      </div>
    </div>
  )
}
