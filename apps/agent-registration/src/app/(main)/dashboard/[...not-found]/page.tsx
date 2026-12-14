"use client";

import { PageHeader } from '@/components/app-page-header';

export default function DashboardNotFound() {
  return (
    <>
      <PageHeader title="Page not found" />
      <div className="flex h-full flex-col items-center justify-center space-y-2 text-center">
        <p className="text-muted-foreground">This section will be added in future updates.</p>
      </div>
    </>
  );
}
