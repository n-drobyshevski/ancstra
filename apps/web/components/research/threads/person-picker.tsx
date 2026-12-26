'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { XIcon } from 'lucide-react';
import type { PersonListItem } from '@ancstra/shared';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';

export interface PickedPerson {
  id: string;
  name: string;
}

/** Find one person in the tree by name. */
export function PersonPicker({ value, onChange, autoFocus }: {
  value: PickedPerson | null;
  onChange: (p: PickedPerson | null) => void;
  autoFocus?: boolean;
}) {
  const t = useTranslations('research.threads.create');
  const tp = useTranslations('research.person');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; people: PersonListItem[] }>({ query: '', people: [] });
  const wanted = query.trim();

  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(wanted)}&limit=6`, { signal: controller.signal })
        .then((r) => (r.ok ? r.json() : { persons: [] }))
        .then((data) => setFound({ query: wanted, people: data.persons ?? [] }))
        .catch(() => { /* aborted by newer text, or offline: keep the last list */ });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [wanted]);

  if (value) {
    return (
      <div className="flex min-h-9 items-center justify-between gap-2 rounded-lg border border-input pl-2.5">
        <span className="min-w-0 truncate text-sm">{value.name}</span>
        <Button type="button" variant="ghost" size="icon" aria-label={t('personClear', { name: value.name })} onClick={() => onChange(null)}>
          <XIcon aria-hidden />
        </Button>
      </div>
    );
  }
  return (
    <Command shouldFilter={false} label={t('person')} className="h-auto rounded-lg border border-input">
      <CommandInput autoFocus={autoFocus} value={query} onValueChange={setQuery} placeholder={t('personPlaceholder')} />
      {wanted && found.query === wanted && (
        <CommandList className="max-h-48">
          <CommandEmpty>{t('personNone')}</CommandEmpty>
          {found.people.map((p) => {
            const name = [p.givenName, p.surname].filter(Boolean).join(' ') || tp('unnamed');
            const dates = [p.birthDate, p.deathDate].filter(Boolean).join(' – ');
            return (
              <CommandItem key={p.id} value={p.id} onSelect={() => { onChange({ id: p.id, name }); setQuery(''); }}>
                <span className="min-w-0 truncate">{name}</span>
                {dates && <span className="shrink-0 text-xs text-muted-foreground">{dates}</span>}
              </CommandItem>
            );
          })}
        </CommandList>
      )}
    </Command>
  );
}
