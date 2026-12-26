'use client';

import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ConflictChoice } from '@/components/research/shared/conflict-choice';
import { useFactTypeLabel } from '@/components/research/shared/labels';
import { send, useAction } from '@/components/research/shared/use-action';
import { Skeleton } from '@/components/ui/skeleton';
import { usePersonConflicts } from '@/lib/research/evidence-client';

/** Where the saved facts about a person disagree, with the evidence for each value. */
export function ConflictsTab({ personId }: { personId: string }) {
  const t = useTranslations('research');
  const label = useFactTypeLabel();
  const { pending, run } = useAction();
  const { conflicts, loaded, error, refetch } = usePersonConflicts(personId);

  if (error) return <p role="alert" className="text-sm">{t('failed')}</p>;
  if (!loaded) return <div className="max-w-2xl space-y-3" aria-busy="true"><Skeleton className="h-5 w-32" /><Skeleton className="h-28 w-full" /></div>;
  if (conflicts.length === 0) return <p className="text-sm text-muted-foreground">{t('conflict.none')}</p>;

  return (
    <div className="max-w-2xl space-y-8">
      {conflicts.map(({ factType, facts }) => (
        <section key={factType} aria-labelledby={`conflict-${factType}`} className="space-y-2">
          <h2 id={`conflict-${factType}`} className="text-base font-medium">{label(factType)}</h2>
          <ConflictChoice
            factType={factType}
            options={facts}
            pending={pending}
            label={t('conflict.choose')}
            onKeep={(acceptedFactId, rejectedFactIds) => run(
              async () => {
                await send('/api/research/conflicts/resolve', { acceptedFactId, rejectedFactIds });
                await refetch();
              },
              { onDone: () => toast.success(t('conflict.kept')), explain: () => t('conflict.stale') },
            )}
          />
        </section>
      ))}
    </div>
  );
}
