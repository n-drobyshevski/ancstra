import { Suspense } from 'react';
import { SettingsPageSkeleton } from '@/components/skeletons/settings-page-skeleton';
import { requirePagePermission } from '@/lib/auth/page-guard';
import { getFamilyDb } from '@/lib/db';
import { listSearchProviders } from '@/lib/settings/server-data';
import { SearchSourcesContent } from './sources-content';

async function SearchSourcesGuarded() {
  // Search-source configuration affects research workflows that admins lead
  // day-to-day; gated at members:manage so admins can toggle providers without
  // owner intervention. Editors / viewers and lensed-down users still redirect.
  const ctx = await requirePagePermission('members:manage');
  const providers = await listSearchProviders(await getFamilyDb(ctx.dbFilename));
  return <SearchSourcesContent initialProviders={providers} />;
}

export default function SearchSourcesPage() {
  return (
    <Suspense
      fallback={
        <SettingsPageSkeleton
          blocks={['heading', 'h-[90px] md:h-[74px]', 'h-[912px] md:h-[852px]']}
          headingClassName="min-h-[68px] md:min-h-12"
        />
      }
    >
      <SearchSourcesGuarded />
    </Suspense>
  );
}
