'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { trpc } from '@/lib/trpc/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';

/**
 * Preview areas: finished enough to use, not finished enough to show to
 * everyone. Off until the user turns them on; reversible at any time. Not
 * tied to the experimental-features policy below it.
 */
export function PreviewFeaturesForm({ initialResearch }: { initialResearch: boolean }) {
  const t = useTranslations('settings.labs.preview');
  const router = useRouter();
  const utils = trpc.useUtils();
  const [research, setResearch] = useState(initialResearch);

  const setMine = trpc.experimental.setMine.useMutation({
    onSuccess: () => {
      // Nav, menus and pages all read this state; refresh both caches.
      void utils.experimental.getMyState.invalidate();
      router.refresh();
    },
  });

  const onChange = (next: boolean) => {
    const previous = research;
    setResearch(next);
    setMine.mutate(
      { overrides: { research: next } },
      {
        onError: () => {
          setResearch(previous);
          toast.error(t('saveFailed'));
        },
      },
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('heading')}</CardTitle>
        <CardDescription>{t('tagline')}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor="preview-research" className="text-base">{t('research.title')}</Label>
              <Badge variant="outline" className="h-5 px-1.5 text-[10px] uppercase tracking-wide">{t('badge')}</Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t('research.hint')}</p>
          </div>
          <Switch
            id="preview-research"
            checked={research}
            onCheckedChange={onChange}
            disabled={setMine.isPending}
            className="mt-1"
          />
        </div>
      </CardContent>
    </Card>
  );
}
