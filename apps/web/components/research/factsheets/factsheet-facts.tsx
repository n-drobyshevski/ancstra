'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { EllipsisIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { FactsheetView, FactView, LinkedAs } from '@ancstra/research';
import { ReverseActionDialog } from '@/components/inbox/reverse-action-dialog';
import { ConflictChoice } from '@/components/research/shared/conflict-choice';
import { useFactTypeLabel, useFactValue } from '@/components/research/shared/labels';
import { SourceLink } from '@/components/research/shared/source-link';
import { send, useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { AddFactsDialog } from './add-facts-dialog';
import { CheckNotes, type Check } from './check-notes';
import { FactQuote } from './fact-quote';
import { linkFactsheets } from './link-request';

const RELATIVE: Record<string, LinkedAs> = {
  parent_name: 'parent', child_name: 'child', spouse_name: 'spouse', sibling_name: 'sibling',
};

interface FactsheetFactsProps {
  sheet: Pick<FactsheetView, 'id' | 'status' | 'conflicts'>;
  /** Grouped by type, in reading order. */
  groups: Array<{ type: string; facts: FactView[] }>;
  checks: Check[];
}

export function FactsheetFacts({ sheet, groups, checks }: FactsheetFactsProps) {
  const t = useTranslations('factsheet.facts');
  const tc = useTranslations('research.conflict');
  const label = useFactTypeLabel();
  const { pending, run } = useAction();
  // Merged and dismissed factsheets are a record of what was decided.
  const editable = sheet.status !== 'merged' && sheet.status !== 'dismissed';

  return (
    <section aria-labelledby="facts" className="space-y-2">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h2 id="facts" className="text-lg font-medium">{t('title')}</h2>
        {editable && <AddFactsDialog factsheetId={sheet.id} />}
      </div>
      {groups.length === 0 && <p className="text-sm text-muted-foreground">{t('none')}</p>}
      {groups.length > 0 && (
        <dl className="divide-y divide-border border-y border-border">
          {groups.map(({ type, facts }) => {
            const conflict = sheet.conflicts.find((c) => c.factType === type);
            const disagreeing = conflict ? facts.filter((f) => conflict.factIds.includes(f.id)) : [];
            const rest = facts.filter((f) => !disagreeing.includes(f));
            return (
              <div key={type} className="gap-4 py-3 sm:grid sm:grid-cols-[9rem_minmax(0,1fr)]">
                <dt className="text-sm text-muted-foreground max-sm:mb-1">{label(type)}</dt>
                {disagreeing.length > 0 && (
                  <dd className="space-y-2 max-sm:mb-2">
                    <p className="text-sm font-medium text-status-warning-text">{t('disagree')}</p>
                    <ConflictChoice
                      factType={type}
                      label={`${label(type)}: ${tc('choose')}`}
                      pending={pending}
                      options={disagreeing.map((f) => ({
                        id: f.id, value: f.value, confidence: f.confidence, quote: f.quote,
                        sourceTitle: f.source?.title ?? null, sourceUrl: f.source?.url ?? null,
                      }))}
                      onKeep={(acceptedFactId, rejectedFactIds) => run(
                        () => send(`/api/research/factsheets/${sheet.id}/conflicts`, { acceptedFactId, rejectedFactIds }),
                        { onDone: () => toast.success(tc('kept')) },
                      )}
                    />
                  </dd>
                )}
                {rest.map((fact) => (
                  <dd key={fact.id} className="sm:col-start-2 max-sm:not-last:mb-3">
                    <FactRow
                      fact={fact}
                      sheetId={sheet.id}
                      checks={checks.filter((c) => c.factId === fact.id && c.code !== 'unresolved_conflict')}
                      decided={sheet.status === 'draft' || sheet.status === 'ready' ? facts.filter((f) => f.accepted !== null) : []}
                      editable={editable}
                    />
                  </dd>
                ))}
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}

interface FactRowProps {
  fact: FactView;
  sheetId: string;
  checks: Check[];
  /** Facts of the same kind somebody has chosen between. */
  decided: FactView[];
  editable: boolean;
}

function FactRow({ fact, sheetId, checks, decided, editable }: FactRowProps) {
  const t = useTranslations('factsheet.facts');
  const tr = useTranslations('research');
  const router = useRouter();
  const value = useFactValue()(fact.type, fact.value);
  const { pending, run } = useAction();
  const [disputing, setDisputing] = useState(false);
  const factsUrl = `/api/research/factsheets/${sheetId}/facts`;
  const setAside = fact.accepted === false;
  const role = RELATIVE[fact.type];

  const remove = () => run(() => send(factsUrl, { factId: fact.id }, 'DELETE'), {
    onDone: () => toast(t('removed'), {
      action: { label: tr('undo'), onClick: () => run(() => send(factsUrl, { factId: fact.id })) },
    }),
  });

  const reopen = () => run(async () => {
    for (const f of decided) await send(`/api/research/facts/${f.id}/reset`, { reason: 'Choice reopened on the factsheet' });
  }, { onDone: () => toast(t('reopened')) });

  const createRelative = (as: LinkedAs) => run(async () => {
    const created = await send<{ id: string }>('/api/research/factsheets', { title: fact.value });
    await linkFactsheets(sheetId, created.id, as, { sourceFactId: fact.id });
    router.push(`/research/factsheets?fs=${created.id}`);
  });

  return (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0 space-y-1">
        <p className={cn('text-sm font-medium wrap-break-word', setAside && 'font-normal text-muted-foreground line-through')}>{value}</p>
        <FactQuote quote={fact.quote} />
        <p className="text-xs text-foreground/70">
          {fact.source && <><SourceLink title={fact.source.title} url={fact.source.url} /> · </>}
          {tr(`confidence.${fact.confidence}`)}
          {setAside && ` · ${t('setAside')}`}
          {fact.contested && <> · <span className="text-status-warning-text">{t('disputed')}</span></>}
        </p>
        {!setAside && <CheckNotes checks={checks} className="text-xs" />}
      </div>
      {editable && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" disabled={pending} aria-label={t('actions', { value })}><EllipsisIcon aria-hidden /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto max-w-72">
            {role && !setAside && (
              <DropdownMenuItem onSelect={() => createRelative(role)}>{t('relative', { name: fact.value })}</DropdownMenuItem>
            )}
            {decided.length > 0 && <DropdownMenuItem onSelect={reopen}>{t('reopen')}</DropdownMenuItem>}
            {!fact.contested && fact.confidence !== 'unknown' && (
              <DropdownMenuItem onSelect={() => setDisputing(true)}>{t('dispute')}</DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={remove}>{t('remove')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <ReverseActionDialog
        open={disputing}
        onOpenChange={setDisputing}
        title={`${t('disputeTitle')}: ${value}`}
        description={t('disputeBody')}
        reasonLabel={t('disputeReason')}
        actionLabel={t('dispute')}
        onConfirm={async (reason) => {
          await send(`/api/research/facts/${fact.id}/dispute`, { reason });
          run(async () => {});
        }}
      />
    </div>
  );
}
