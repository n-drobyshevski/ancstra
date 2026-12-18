'use client';

import { Suspense, useState } from 'react';
import { StorageUsage, StorageUsageSkeleton } from '@/components/settings/storage-usage';
import { DataSettings } from '@/components/settings/data-settings';
import { SettingsMobileHeader } from '@/components/settings/settings-mobile-header';
import type { StorageUsageData } from '@/lib/settings/server-data';

/** `storage` is null for roles the storage API refuses (it needs
 *  settings:manage), so they get no card and no failing request. */
export function DataContent({ storage }: { storage: Promise<StorageUsageData> | null }) {
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <div className="space-y-6">
      <SettingsMobileHeader title="Data & Storage" />
      <div>
        <h2 className="text-lg font-semibold">Data & Storage</h2>
        <p className="text-sm text-muted-foreground">
          Manage your database, backups, and cached data.
        </p>
      </div>
      {storage && (
        <Suspense fallback={<StorageUsageSkeleton />}>
          <StorageUsage initial={storage} refreshKey={refreshKey} />
        </Suspense>
      )}
      <DataSettings onDataChanged={() => setRefreshKey((k) => k + 1)} />
    </div>
  );
}
