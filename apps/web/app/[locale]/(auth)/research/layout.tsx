import { Suspense, type ReactNode } from 'react';
import { PagePadding } from '@/components/page-padding';
import { ResearchPreviewNotice } from '@/components/research/research-preview-notice';
import { ThreadHeaderBar } from '@/components/research/threads/thread-header-bar';
import { requireAuthContext } from '@/lib/auth/context';
import { isResearchPreviewOn } from '@/lib/research/preview';

/** The signed-in user is only known per request, so everything here waits in Suspense. */
export default function ResearchLayout({ children }: { children: ReactNode }) {
  return <Suspense fallback={null}><ResearchShell>{children}</ResearchShell></Suspense>;
}

async function ResearchShell({ children }: { children: ReactNode }) {
  const ctx = await requireAuthContext();
  if (!(await isResearchPreviewOn(ctx.userId))) {
    return <PagePadding><ResearchPreviewNotice /></PagePadding>;
  }
  return (
    <>
      <ThreadHeaderBar />
      {children}
    </>
  );
}
