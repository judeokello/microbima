'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import {
  getBrandAmbassadorLoginHistory,
  BrandAmbassadorLoginHistoryItem,
} from '@/lib/api'

interface LoginHistorySheetProps {
  brandAmbassadorId: string | null
  brandAmbassadorName: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

function formatDateTime(dateString: string) {
  return new Date(dateString).toLocaleString('en-KE', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatAction(action: string) {
  if (action === 'login') return 'Login'
  if (action === 'logout') return 'Logout'
  return action
}

export default function LoginHistorySheet({
  brandAmbassadorId,
  brandAmbassadorName,
  open,
  onOpenChange,
}: LoginHistorySheetProps) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [items, setItems] = useState<BrandAmbassadorLoginHistoryItem[]>([])
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(0)
  const [total, setTotal] = useState(0)

  const loadPage = useCallback(
    async (pageToLoad: number) => {
      if (!brandAmbassadorId) return
      setLoading(true)
      setError(null)
      try {
        const result = await getBrandAmbassadorLoginHistory(brandAmbassadorId, pageToLoad, 20)
        setItems(result.items)
        setPage(result.pagination.page)
        setTotalPages(result.pagination.totalPages)
        setTotal(result.pagination.total)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load login history')
        setItems([])
      } finally {
        setLoading(false)
      }
    },
    [brandAmbassadorId],
  )

  useEffect(() => {
    if (open && brandAmbassadorId) {
      void loadPage(1)
    }
    if (!open) {
      setItems([])
      setPage(1)
      setTotalPages(0)
      setTotal(0)
      setError(null)
    }
  }, [open, brandAmbassadorId, loadPage])

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Login history</SheetTitle>
          <SheetDescription>
            Recent sign-in and sign-out events for {brandAmbassadorName}
          </SheetDescription>
        </SheetHeader>

        <div className="px-4 pb-6 space-y-4">
          {loading && (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin mr-2" />
              Loading…
            </div>
          )}

          {!loading && error && (
            <p className="text-sm text-destructive py-4 text-center">{error}</p>
          )}

          {!loading && !error && items.length === 0 && (
            <p className="text-sm text-muted-foreground py-8 text-center">
              No login history found
            </p>
          )}

          {!loading && !error && items.length > 0 && (
            <>
              <ul className="space-y-3">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-md border px-3 py-2 text-sm"
                  >
                    <div className="font-medium">{formatAction(item.action)}</div>
                    <div className="text-muted-foreground">
                      {formatDateTime(item.createdAt)}
                    </div>
                  </li>
                ))}
              </ul>

              <div className="flex items-center justify-between pt-2">
                <p className="text-xs text-muted-foreground">
                  Page {page}
                  {totalPages > 0 ? ` of ${totalPages}` : ''}
                  {total > 0 ? ` · ${total} events` : ''}
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1 || loading}
                    onClick={() => void loadPage(page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={totalPages === 0 || page >= totalPages || loading}
                    onClick={() => void loadPage(page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
