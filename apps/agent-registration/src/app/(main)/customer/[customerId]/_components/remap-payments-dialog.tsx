'use client';

import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Loader2 } from 'lucide-react';
import {
  listUnmappedMpesaPaymentsForRemap,
  remapMpesaPaymentsToPolicy,
  type UnmappedMpesaPaymentItem,
  type UnmappedMpesaPaymentsPagination,
} from '@/lib/api';
import {
  isRemapPageFullySelected,
  toggleRemapPageSelection,
  toggleRemapPaymentId,
} from '@/lib/remap-payments-selection';

interface RemapPaymentsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customerId: string;
  policyId: string;
  productName: string;
  onSuccess: (message: string) => void;
}

export default function RemapPaymentsDialog({
  open,
  onOpenChange,
  customerId,
  policyId,
  productName,
  onSuccess,
}: RemapPaymentsDialogProps) {
  const [accountNumber, setAccountNumber] = useState('');
  const [items, setItems] = useState<UnmappedMpesaPaymentItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lookedUp, setLookedUp] = useState(false);
  const [pagination, setPagination] = useState<UnmappedMpesaPaymentsPagination | null>(null);
  const [loadedAccountNumber, setLoadedAccountNumber] = useState('');

  const resetState = () => {
    setAccountNumber('');
    setItems([]);
    setSelectedIds(new Set());
    setReason('');
    setError(null);
    setLookedUp(false);
    setPagination(null);
    setLoadedAccountNumber('');
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) resetState();
    onOpenChange(next);
  };

  const loadPage = async (account: string, page: number, clearSelection: boolean) => {
    if (!account) {
      setError('Payment account number is required');
      return;
    }
    setLoading(true);
    setError(null);
    if (clearSelection) {
      setSelectedIds(new Set());
    }
    try {
      const res = await listUnmappedMpesaPaymentsForRemap(customerId, policyId, account, page);
      setItems(res.items.slice(0, 20));
      setPagination(res.pagination);
      setLookedUp(true);
      setLoadedAccountNumber(account);
      if (res.items.length === 0 && (res.pagination?.totalItems ?? 0) === 0) {
        setError('No unmapped processed payments found for that account number');
      }
    } catch (e) {
      if (clearSelection) {
        setItems([]);
        setPagination(null);
        setLookedUp(false);
        setLoadedAccountNumber('');
      }
      setError(e instanceof Error ? e.message : 'Lookup failed');
    } finally {
      setLoading(false);
    }
  };

  const handleLookup = async () => {
    await loadPage(accountNumber.trim(), 1, true);
  };

  const handlePageChange = async (page: number) => {
    await loadPage(loadedAccountNumber, page, false);
  };

  const toggleId = (id: string, checked: boolean) => {
    setSelectedIds((prev) => toggleRemapPaymentId(prev, id, checked));
  };

  const toggleAll = (checked: boolean) => {
    setSelectedIds((prev) =>
      toggleRemapPageSelection(
        prev,
        items.map((i) => i.id),
        checked
      )
    );
  };

  const handleSubmit = async () => {
    if (!reason.trim()) {
      setError('Reason is required');
      return;
    }
    if (selectedIds.size === 0) {
      setError('Select at least one payment');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await remapMpesaPaymentsToPolicy(customerId, policyId, {
        accountNumber: loadedAccountNumber || accountNumber.trim(),
        itemIds: [...selectedIds],
        reason: reason.trim(),
      });
      const msg = res.note ? `${res.message}. ${res.note}` : res.message;
      onSuccess(msg);
      handleOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Remap failed');
    } finally {
      setSubmitting(false);
    }
  };

  const pageIds = items.map((i) => i.id);
  const allSelected = isRemapPageFullySelected(selectedIds, pageIds);
  const showPagination =
    pagination != null && (pagination.hasNextPage || pagination.hasPreviousPage);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Remap payments</DialogTitle>
          <DialogDescription>
            Look up unmapped M-Pesa payments by the account number entered on M-Pesa, then map
            selected payments onto {productName}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="flex gap-2 items-end">
            <div className="flex-1">
              <Label htmlFor="remap-account">Payment account number entered</Label>
              <Input
                id="remap-account"
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                placeholder="Wrong account number from M-Pesa"
                disabled={loading || submitting}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleLookup()}
              disabled={loading || submitting}
            >
              {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Load
            </Button>
          </div>

          {lookedUp && items.length > 0 && (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <Checkbox
                        checked={allSelected}
                        onCheckedChange={(v) => toggleAll(v === true)}
                        aria-label="Select all"
                      />
                    </TableHead>
                    <TableHead>Reference</TableHead>
                    <TableHead>Amount</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Source</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>
                        <Checkbox
                          checked={selectedIds.has(item.id)}
                          onCheckedChange={(v) => toggleId(item.id, v === true)}
                          aria-label={`Select ${item.transactionReference}`}
                        />
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {item.transactionReference}
                      </TableCell>
                      <TableCell>{item.paidIn.toLocaleString()}</TableCell>
                      <TableCell className="text-xs">
                        {new Date(item.completionTime).toLocaleString()}
                      </TableCell>
                      <TableCell>{item.source}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {showPagination && pagination && (
                <div className="flex items-center justify-between border-t px-3 py-2">
                  <span className="text-sm text-muted-foreground">
                    Page {pagination.page} of {pagination.totalPages} ({pagination.totalItems}{' '}
                    total)
                    {selectedIds.size > 0 ? ` · ${selectedIds.size} selected` : ''}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handlePageChange(pagination.page - 1)}
                      disabled={!pagination.hasPreviousPage || loading || submitting}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handlePageChange(pagination.page + 1)}
                      disabled={!pagination.hasNextPage || loading || submitting}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <Label htmlFor="remap-reason">Reason (required)</Label>
            <Textarea
              id="remap-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={400}
              disabled={submitting}
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button
            onClick={() => void handleSubmit()}
            disabled={submitting || selectedIds.size === 0 || !reason.trim()}
          >
            {submitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Remap selected
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
