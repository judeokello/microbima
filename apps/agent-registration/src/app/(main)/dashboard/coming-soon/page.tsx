import { PageHeader } from '@/components/app-page-header';

export default function Page() {
  return (
    <>
      <PageHeader title="Page not found" />
      <div className="flex h-full flex-col items-center justify-center space-y-2 text-center">
        <p className="text-muted-foreground">This page is under development and will be available in future updates.</p>
      </div>
    </>
  );
}
