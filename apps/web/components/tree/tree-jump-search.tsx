'use client';

import { isKnownLiving } from '@ancstra/shared/living';
import { useMemo, useState } from 'react';
import type { PersonListItem } from '@ancstra/shared';
import { useTranslations } from 'next-intl';
import { Home, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { searchPersons } from '@/lib/tree/person-search';
import { lifespanParts } from '@/lib/tree/lifespan';

interface TreeJumpSearchProps {
  persons: readonly PersonListItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onJump: (personId: string) => void;
  homePersonId: string | null;
  /** Recently visited people, newest first, shown before anything is typed. */
  recentIds: readonly string[];
  /** `mobile`: a full-width search field for the phone bar. */
  variant?: 'toolbar' | 'mobile';
}

function years(p: PersonListItem): string {
  const l = lifespanParts(p.birthDate, p.deathDate, isKnownLiving(p));
  switch (l.kind) {
    case 'range': return `${l.birth}–${l.death}`;
    case 'living': return `${l.birth}–`;
    case 'born': return `${l.birth}–?`;
    case 'died': return `?–${l.death}`;
    default: return '';
  }
}

/**
 * Jump-to-person box for the canvas. Opens from the toolbar or with `J`,
 * filters the people already on the canvas as you type, and centres the
 * camera on the one you pick.
 */
export function TreeJumpSearch({
  persons,
  open,
  onOpenChange,
  onJump,
  homePersonId,
  recentIds,
  variant = 'toolbar',
}: TreeJumpSearchProps) {
  const t = useTranslations('tree.toolbar.jump');
  const [query, setQuery] = useState('');

  const byId = useMemo(() => new Map(persons.map((p) => [p.id, p])), [persons]);
  const results = useMemo(() => searchPersons(persons, query), [persons, query]);
  const recent = useMemo(
    () => recentIds.map((id) => byId.get(id)).filter((p): p is PersonListItem => !!p),
    [recentIds, byId],
  );
  const home = homePersonId ? byId.get(homePersonId) ?? null : null;

  const pick = (id: string) => {
    onJump(id);
    onOpenChange(false);
    setQuery('');
  };

  const row = (p: PersonListItem) => (
    <CommandItem key={p.id} value={p.id} onSelect={() => pick(p.id)} className="gap-2">
      <span className="min-w-0 flex-1 truncate">
        {p.id === homePersonId && (
          <Home className="mr-1 inline size-3 -translate-y-px text-primary" aria-hidden />
        )}
        {p.givenName}{' '}
        <span className="[font-variant-caps:all-small-caps] tracking-wide">{p.surname}</span>
      </span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{years(p)}</span>
    </CommandItem>
  );

  const showIdle = query.trim() === '';

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setQuery('');
      }}
    >
      <PopoverTrigger asChild>
        {variant === 'mobile' ? (
          // Phones: a search field the width of the bar, like a map app's.
          <button
            type="button"
            className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full border bg-muted/50 px-3.5 text-left text-sm text-muted-foreground"
          >
            <Search className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{t('trigger')}</span>
          </button>
        ) : (
          <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-xs text-muted-foreground">
            <Search className="size-3.5" aria-hidden />
            <span>{t('trigger')}</span>
            <kbd className="ml-1 rounded border border-border px-1 font-mono text-[10px] leading-4">J</kbd>
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align={variant === 'mobile' ? 'start' : 'end'}
        className={variant === 'mobile' ? 'w-[calc(100vw-1rem)] p-0' : 'w-80 p-0'}
      >
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder={t('placeholder')}
          />
          <CommandList>
            {showIdle ? (
              <>
                {home && (
                  <CommandGroup heading={t('homeHeading')}>{row(home)}</CommandGroup>
                )}
                {recent.length > 0 && (
                  <CommandGroup heading={t('recentHeading')}>
                    {recent.filter((p) => p.id !== homePersonId).map(row)}
                  </CommandGroup>
                )}
                {!home && recent.length === 0 && (
                  <p className="px-3 py-6 text-center text-xs text-muted-foreground">{t('hint')}</p>
                )}
              </>
            ) : (
              <>
                <CommandEmpty>{t('empty')}</CommandEmpty>
                {results.length > 0 && <CommandGroup>{results.map(row)}</CommandGroup>}
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
