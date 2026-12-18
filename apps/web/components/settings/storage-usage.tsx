'use client';

import { use, useEffect, useState, useCallback } from 'react';
import { Database, Archive, Image } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

interface StorageData {
  total: number;
  database: number;
  archives: number;
  screenshots: number;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

const categories = [
  { key: 'database' as const, icon: Database, color: 'bg-blue-500' },
  { key: 'archives' as const, icon: Archive, color: 'bg-indigo-500' },
  { key: 'screenshots' as const, icon: Image, color: 'bg-emerald-500' },
];

/** Same size as the loaded card, so nothing shifts when it arrives. */
export function StorageUsageSkeleton() {
  const t = useTranslations('settings.data.storage');
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-3 w-full rounded-full" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * `initial` is a promise the server page started, read inside the caller's
 * Suspense boundary; the walk over the archive folders then never holds up
 * the rest of the page. A new `refreshKey` (after a cleanup) refetches.
 */
export function StorageUsage({ initial, refreshKey = 0 }: { initial: Promise<StorageData>; refreshKey?: number }) {
  const t = useTranslations('settings.data.storage');
  const first = use(initial);
  const [fresh, setFresh] = useState<StorageData | null>(null);
  const [loading, setLoading] = useState(false);

  const fetchStorage = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/settings/storage');
      if (res.ok) setFresh(await res.json());
    } catch {
      // keep the last numbers
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (refreshKey > 0) fetchStorage();
  }, [fetchStorage, refreshKey]);

  const data = fresh ?? first;
  if (loading && !fresh) return <StorageUsageSkeleton />;
  if (!data) return null;

  const maxDisplay = Math.max(data.total, 1);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Progress bar */}
        <div>
          <div className="flex items-center justify-between text-sm mb-1.5">
            <span className="text-muted-foreground">{t('total')}</span>
            <span className="font-medium">{formatBytes(data.total)}</span>
          </div>
          <div className="h-3 w-full rounded-full bg-muted overflow-hidden flex">
            {categories.map(({ key, color }) => {
              const pct = (data[key] / maxDisplay) * 100;
              if (pct === 0) return null;
              return (
                <div
                  key={key}
                  className={`${color} h-full transition-all`}
                  style={{ width: `${pct}%` }}
                />
              );
            })}
          </div>
        </div>

        {/* Breakdown */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {categories.map(({ key, icon: Icon, color }) => (
            <div key={key} className="flex items-center gap-2">
              <div className={`size-2.5 rounded-full ${color}`} />
              <div className="flex items-center gap-1.5 text-sm">
                <Icon className="size-3.5 text-muted-foreground" />
                <span className="text-muted-foreground">{t(key)}</span>
              </div>
              <span className="ml-auto text-sm font-medium">
                {formatBytes(data[key])}
              </span>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
