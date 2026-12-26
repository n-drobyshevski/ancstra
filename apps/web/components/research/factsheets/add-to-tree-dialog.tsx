'use client';

import { useEffect, useId, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { DuplicateMatch, FactsheetView, LinkProblem } from '@ancstra/research';
import { send, useAction } from '@/components/research/shared/use-action';
import { PersonPicker, type PickedPerson } from '@/components/research/threads/person-picker';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';

interface AddToTreeDialogProps {
  sheet: Pick<FactsheetView, 'id' | 'title' | 'cluster' | 'relatives' | 'linkProblems'>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AddToTreeDialog({ sheet, open, onOpenChange }: AddToTreeDialogProps) {
  const t = useTranslations('factsheet.add');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('title')}: {sheet.title}</DialogTitle></DialogHeader>
        <AddToTreeForm sheet={sheet} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

const NEW = 'new';
const OTHER = 'other';
const FIELDS = ['name', 'birth_date', 'death_date', 'birth_place', 'relatives', 'patronymic', 'sex'] as const;

function AddToTreeForm({ sheet, onDone }: { sheet: AddToTreeDialogProps['sheet']; onDone: () => void }) {
  const t = useTranslations('factsheet.add');
  const id = useId();
  const { pending, run } = useAction();
  const [matches, setMatches] = useState<DuplicateMatch[] | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [other, setOther] = useState<PickedPerson | null>(null);

  const others = sheet.cluster.filter((m) => m.id !== sheet.id);
  const linkedBlocked = sheet.cluster.some((m) => m.blocked);
  const [withLinked, setWithLinked] = useState(false);
  const list = new Intl.ListFormat(useLocale(), { type: 'conjunction' });
  const problems = choice !== NEW ? [] : withLinked ? sheet.linkProblems.together : sheet.linkProblems.alone;

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/research/factsheets/${sheet.id}/duplicates`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : { matches: [] }))
      .then(({ matches: found }: { matches: DuplicateMatch[] }) => {
        setMatches(found);
        // With look-alikes in the tree, creating a person must be a choice.
        if (found.length === 0) setChoice((c) => c ?? NEW);
      })
      .catch(() => { if (!controller.signal.aborted) setMatches([]); });
    return () => controller.abort();
  }, [sheet.id]);

  const target = choice === OTHER ? other?.id : choice === NEW ? undefined : choice ?? undefined;
  const complete = (choice === NEW || Boolean(target)) && problems.length === 0;

  const add = () => run(() => send(`/api/research/factsheets/${sheet.id}/promote`, {
    mode: choice === NEW ? 'create' : 'merge',
    mergeTargetPersonId: target,
    cluster: choice === NEW && others.length > 0 && withLinked,
    reason: 'Added from the factsheet page',
  }), {
    onDone: () => { toast.success(t('done')); onDone(); },
    explain: (code) => (code === 'FactsheetNotPromotable' || code === 'ClusterFamilyInvalid' ? t('blocked') : undefined),
  });

  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (complete) add(); }}>
      <div className="grid gap-2">
        <p id={`${id}-who`} className="font-medium">{t('who')}</p>
        <RadioGroup aria-labelledby={`${id}-who`} value={choice ?? ''} onValueChange={setChoice} className="gap-0 divide-y divide-border rounded-md border border-border">
          <Option value={NEW} id={`${id}-new`}>{t('newPerson')}</Option>
          {matches?.slice(0, 5).map((m) => (
            <Option key={m.personId} value={m.personId} id={`${id}-${m.personId}`} note={<MatchNote match={m} />}>
              {[m.givenName, m.surname].filter(Boolean).join(' ')}
            </Option>
          ))}
          <Option value={OTHER} id={`${id}-other`}>{t('someone')}</Option>
        </RadioGroup>
        {matches === null && <p className="text-xs text-muted-foreground" role="status">{t('checking')}</p>}
        {choice === OTHER && <PersonPicker value={other} onChange={setOther} />}
        {choice !== null && choice !== NEW && <p className="text-sm">{t('mergeNote')}</p>}
      </div>

      {choice === NEW && others.length > 0 && (
        <div className="flex gap-3">
          <Checkbox
            id={`${id}-linked`}
            checked={withLinked}
            disabled={linkedBlocked}
            onCheckedChange={(v) => setWithLinked(v === true)}
            className="mt-0.5"
          />
          <div className="min-w-0 space-y-1">
            <label htmlFor={`${id}-linked`}>{t('linked', { count: others.length })}</label>
            <ul className="text-muted-foreground">
              {others.map((m) => (
                <li key={m.id}>
                  {m.title}
                  {m.blocked && `, ${t(m.blocked === 'no_facts' ? 'blockedNoFacts' : 'blockedConflicts')}`}
                </li>
              ))}
            </ul>
            {linkedBlocked && <p>{t('linkedBlocked')}</p>}
          </div>
        </div>
      )}

      {choice === NEW && problems.length === 0 && sheet.relatives.length > 0 && (
        <p>{t('relatives', { count: sheet.relatives.length, names: list.format(sheet.relatives.map((r) => t('quoted', { title: r.title }))) })}</p>
      )}
      {problems.length > 0 && (
        <ul role="alert" className="space-y-1 text-destructive">
          {problems.map((p, i) => <li key={i}><Problem problem={p} list={list} /></li>)}
        </ul>
      )}

      <DialogFooter>
        <Button type="submit" disabled={!complete || pending}>{t(pending ? 'adding' : 'submit')}</Button>
      </DialogFooter>
    </form>
  );
}

function Problem({ problem, list }: { problem: LinkProblem; list: Intl.ListFormat }) {
  const t = useTranslations('factsheet.add');
  // Titles have commas of their own, so each is quoted.
  const names = (titles: string[]) => list.format(titles.map((title) => t('quoted', { title })));
  return problem.kind === 'circle'
    ? t('circle', { people: names(problem.people) })
    : t('tooManyParents', { child: names([problem.child]), parents: names(problem.parents), inTree: problem.inTree });
}

function Option({ value, id, note, children }: { value: string; id: string; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-3 px-3 py-2.5 max-md:min-h-11">
      <RadioGroupItem value={value} id={id} className="mt-0.5" />
      <span className="min-w-0">
        <span className="block wrap-break-word">{children}</span>
        {note}
      </span>
    </label>
  );
}

function MatchNote({ match }: { match: DuplicateMatch }) {
  const t = useTranslations('factsheet.add');
  const tf = useTranslations('factsheet.field');
  const list = new Intl.ListFormat(useLocale(), { type: 'unit', style: 'short' });
  const names = (fields: string[]) => list.format(FIELDS.filter((f) => fields.includes(f)).map((f) => tf(f)));
  const agrees = names(match.matched);
  const differs = names(match.contradicts);
  return (
    <span className="block text-xs text-muted-foreground">
      {[
        t('match', { percent: String(Math.round(match.score * 100)) }),
        agrees && t('agrees', { fields: agrees }),
        differs && t('differs', { fields: differs }),
      ].filter(Boolean).join(' · ')}
      {match.notOurs && (
        <span className="block text-foreground">{t('notOurs', { reason: match.notOurs.reason ?? 'none' })}</span>
      )}
    </span>
  );
}
