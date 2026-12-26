'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { SpareFact } from '@ancstra/research';
import { useFactTypeLabel, useFactValue } from '@/components/research/shared/labels';
import { send, useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';

export function AddFactsDialog({ factsheetId }: { factsheetId: string }) {
  const t = useTranslations('factsheet');
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline">{t('facts.add')}</Button></DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('addFacts.title')}</DialogTitle>
          <DialogDescription>{t('addFacts.body')}</DialogDescription>
        </DialogHeader>
        <AddFactsForm factsheetId={factsheetId} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function AddFactsForm({ factsheetId, onDone }: { factsheetId: string; onDone: () => void }) {
  const t = useTranslations('factsheet.addFacts');
  const tr = useTranslations('research');
  const locale = useLocale();
  const label = useFactTypeLabel();
  const valueText = useFactValue();
  const { pending, run } = useAction();
  const [facts, setFacts] = useState<SpareFact[] | 'failed' | null>(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/research/facts/spare', { signal: controller.signal })
      .then(async (r) => setFacts(r.ok ? (await r.json()).facts : 'failed'))
      .catch(() => { if (!controller.signal.aborted) setFacts('failed'); });
    return () => controller.abort();
  }, []);

  if (facts === null) return <div className="space-y-3" aria-busy="true"><Skeleton className="h-8" /><Skeleton className="h-32" /></div>;
  if (facts === 'failed') return <p role="alert">{tr('failed')}</p>;
  if (facts.length === 0) return <p>{t('none')}</p>;

  const needle = query.trim().toLocaleLowerCase(locale);
  const shown = facts.filter((f) => !needle
    || [valueText(f.type, f.value), label(f.type), f.personName, f.sourceTitle].some((s) => s?.toLocaleLowerCase(locale).includes(needle)));
  const toggle = (id: string) => setPicked((old) => {
    const next = new Set(old);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          for (const factId of picked) await send(`/api/research/factsheets/${factsheetId}/facts`, { factId });
        }, { onDone });
      }}
    >
      <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('search')} placeholder={t('search')} />
      {shown.length === 0
        ? <p className="py-4 text-muted-foreground">{t('noMatch')}</p>
        : (
          <ul className="max-h-[45dvh] divide-y divide-border overflow-y-auto rounded-md border border-border">
            {shown.map((f) => (
              <li key={f.id}>
                <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5">
                  <Checkbox checked={picked.has(f.id)} onCheckedChange={() => toggle(f.id)} className="mt-0.5" />
                  <span className="min-w-0">
                    <span className="block wrap-break-word">
                      <span className="text-muted-foreground">{label(f.type)}: </span>{valueText(f.type, f.value)}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {[f.personName && t('about', { name: f.personName }), f.sourceTitle ?? tr('conflict.noSource'), tr(`confidence.${f.confidence}`)].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      <DialogFooter>
        <Button type="submit" disabled={picked.size === 0 || pending}>{pending ? tr('saving') : t('submit', { count: picked.size })}</Button>
      </DialogFooter>
    </form>
  );
}
