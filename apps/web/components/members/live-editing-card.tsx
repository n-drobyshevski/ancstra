'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc/client';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

/** Turns live editing on or off for everyone in the family, at once. */
export function LiveEditingCard({ initialOn }: { initialOn: boolean }) {
  const t = useTranslations('settings.members.liveEditing');
  const [on, setOn] = useState(initialOn);
  const save = trpc.family.setLiveEditing.useMutation({
    onSuccess: (saved) => toast.success(t(saved.on ? 'turnedOn' : 'turnedOff')),
    onError: () => {
      setOn((wanted) => !wanted);
      toast.error(t('failed'));
    },
  });

  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <Label htmlFor="live-editing" className="text-base">{t('title')}</Label>
          <p id="live-editing-hint" className="mt-1 max-w-prose text-sm text-muted-foreground">{t('hint')}</p>
        </div>
        <Switch
          id="live-editing"
          aria-describedby="live-editing-hint"
          checked={on}
          disabled={save.isPending}
          onCheckedChange={(next) => {
            setOn(next);
            save.mutate({ on: next });
          }}
          className="mt-1"
        />
      </CardContent>
    </Card>
  );
}
