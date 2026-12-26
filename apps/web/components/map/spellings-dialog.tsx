'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { MapData } from '@/lib/map/map-data';
import { likeness, listSpellings, type Spelling, type SurnameSets } from '@/lib/map/surnames';

/** Not the search field: on a phone that would open the keyboard over the list. */
const focusOn = (el: HTMLElement | null) => el?.focus();
const ROW = 'flex min-h-9 w-full items-center gap-2.5 rounded-md px-2 py-1 text-left hover:bg-accent max-md:min-h-11';

interface SpellingsDialogProps {
  people: MapData['people'];
  sets: SurnameSets;
  /** `others` become the only spellings that count as one with `surname`. */
  onSave: (surname: string, others: string[]) => Promise<void>;
}

/** Joins spellings of one surname, so that they share a color. First the surname, then its other spellings. */
export function SpellingsDialog({ people, sets, onSave }: SpellingsDialogProps) {
  const t = useTranslations('map.spellings');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<Spelling | null>(null);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const [saving, setSaving] = useState(false);

  const spellings = open ? listSpellings(people, sets) : [];
  const matesOf = (s: Spelling) => spellings.filter((o) => o.key !== s.key && s.setId !== null && o.setId === s.setId);
  const matching = (list: Spelling[]) => list.filter((s) => s.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  const choose = (s: Spelling | null) => {
    setChosen(s);
    setTicked(s ? matesOf(s).map((o) => o.key) : []);
    setQuery('');
  };
  const save = async () => {
    if (!chosen) return;
    setSaving(true);
    try {
      await onSave(chosen.name, spellings.filter((s) => ticked.includes(s.key)).map((s) => s.name));
      choose(null);
    } catch {
      // The page has said so. What was ticked stays, to try again.
    } finally {
      setSaving(false);
    }
  };

  const others = chosen ? spellings.filter((s) => s.key !== chosen.key) : [];
  /** Those that are joined already come with the similar ones. They keep their place when unticked. */
  const rank = (s: Spelling) => (chosen?.setId && s.setId === chosen.setId ? 2 : chosen ? likeness(chosen.name, s.name) : 0);
  const alike = others.filter((s) => rank(s) > 0).sort((a, b) => rank(b) - rank(a));
  const sections = [
    { id: 'alike', label: t('alike'), list: matching(alike) },
    { id: 'rest', label: t('rest'), list: matching(others.filter((s) => !alike.includes(s))) },
  ].filter((s) => s.list.length > 0);
  /** A joined surname is one row, under its commonest spelling. */
  const surnames = matching(spellings).filter((s, _, all) => s.setId === null || all.find((o) => o.setId === s.setId) === s);

  const names = (list: Spelling[]) => list.map((s) => s.name).join(', ');
  const count = (n: number) => <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{t('people', { count: n })}</span>;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        choose(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="-ml-2.5 shrink-0 max-md:h-9">{t('open')}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[min(40rem,calc(100dvh-2rem))] grid-rows-[auto_auto_minmax(0,1fr)] sm:max-w-md" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle key={chosen?.key ?? ''} ref={focusOn} tabIndex={-1} className="pr-8 leading-snug outline-none">
            {chosen ? t('titleOf', { surname: chosen.name }) : t('title')}
          </DialogTitle>
          <DialogDescription>{chosen ? t('helpOf') : t('help')}</DialogDescription>
        </DialogHeader>
        <Input type="search" aria-label={t('search')} placeholder={t('search')} value={query} onChange={(e) => setQuery(e.target.value)} className="max-md:h-11" />
        <div className="-mx-2 overflow-y-auto">
          {(chosen ? sections : surnames).length === 0 && <p className="px-2 text-muted-foreground">{t('noMatches', { query })}</p>}
          {chosen ? (
            sections.map(({ id, label, list }) => (
              <div key={id} role="group" aria-label={label} className="pb-2">
                <p className="px-2 py-1 text-xs font-medium text-muted-foreground">{label}</p>
                {list.map((s) => {
                  const elsewhere = s.setId !== null && s.setId !== chosen.setId ? matesOf(s) : [];
                  return (
                    <label key={s.key} className={`${ROW} cursor-pointer`}>
                      <Checkbox
                        checked={ticked.includes(s.key)}
                        onCheckedChange={(on) => setTicked(on === true ? [...ticked, s.key] : ticked.filter((k) => k !== s.key))}
                      />
                      <span className="min-w-0 flex-1 break-words">
                        {s.name}
                        {elsewhere.length > 0 && <span className="block text-xs text-muted-foreground">{t('joinedWith', { names: names(elsewhere) })}</span>}
                      </span>
                      {count(s.people)}
                    </label>
                  );
                })}
              </div>
            ))
          ) : (
            <ul>
              {surnames.map((s) => {
                const all = [s, ...matesOf(s)];
                return (
                  <li key={s.key}>
                    <button type="button" onClick={() => choose(s)} className={`${ROW} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset`}>
                      <span className="min-w-0 flex-1 break-words">{names(all)}</span>
                      {count(all.reduce((n, o) => n + o.people, 0))}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {chosen && (
          <DialogFooter className="flex-row justify-end">
            <Button variant="ghost" className="max-md:h-11" onClick={() => choose(null)}>{t('back')}</Button>
            <Button className="max-md:h-11" disabled={saving} onClick={() => void save()}>{t('save')}</Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
