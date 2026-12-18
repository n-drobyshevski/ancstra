import { Suspense } from 'react';
import { SettingsPageSkeleton } from '@/components/skeletons/settings-page-skeleton';
import { hasPermission } from '@ancstra/auth';
import { requirePagePermission } from '@/lib/auth/page-guard';
import { getStorageUsage } from '@/lib/settings/server-data';
import { DataContent } from './data-content';

async function DataGuarded() {
  // Backups, cache, and destructive cleanups are sensitive — gate at gedcom:export
  // (editor+) so admins/editors can manage data, viewers redirect away.
  // Destructive actions inside the content require additional perms (e.g. tree:delete).
  const ctx = await requirePagePermission('gedcom:export');
  // Started here, not awaited: the card reads it in its own Suspense boundary.
  const storage = hasPermission(ctx.role, 'settings:manage') ? getStorageUsage(ctx.dbFilename) : null;
  return <DataContent storage={storage} />;
}

export default function DataPage() {
  return (
    <Suspense fallback={<SettingsPageSkeleton blocks={['heading', 'h-[216px] md:h-[144px]', 'h-[360px] md:h-[304px]']} />}>
      <DataGuarded />
    </Suspense>
  );
}
