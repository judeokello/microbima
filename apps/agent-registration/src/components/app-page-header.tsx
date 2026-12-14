'use client'

import Image from 'next/image'
import { useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export const APP_PAGE_HEADER_SLOT_ID = 'app-page-header-slot'

export function AppChromeMain({
  showLogo,
  children,
}: {
  showLogo: boolean
  children: ReactNode
}) {
  return (
    <main className="flex-1 bg-gray-100 p-6">
      <div className="mb-6 flex items-center gap-4">
        {showLogo ? (
          <Image
            src="/maishapoalogo1.png"
            alt="MaishaPoa Logo"
            width={180}
            height={60}
            priority
            style={{ height: 'auto' }}
            className="shrink-0 object-contain"
          />
        ) : null}
        <div id={APP_PAGE_HEADER_SLOT_ID} className="min-w-0 flex-1" />
      </div>
      {children}
    </main>
  )
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
}) {
  const [slot, setSlot] = useState<HTMLElement | null | undefined>(undefined)

  useLayoutEffect(() => {
    setSlot(document.getElementById(APP_PAGE_HEADER_SLOT_ID))
  }, [])

  const content = (
    <div className="flex w-full min-w-0 items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-3xl font-bold leading-tight text-gray-900">{title}</h1>
        {description ? (
          <div className="mt-1 text-muted-foreground">{description}</div>
        ) : null}
      </div>
      {actions ? <div className="shrink-0">{actions}</div> : null}
    </div>
  )

  if (slot === undefined) {
    return null
  }
  if (slot) {
    return createPortal(content, slot)
  }
  return content
}
