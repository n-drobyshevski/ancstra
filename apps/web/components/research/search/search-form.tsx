'use client';

import { useId, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { XIcon } from 'lucide-react';
import { PersonPicker } from '@/components/research/threads/person-picker';
import { PersonLink } from '@/components/research/shared/person-link';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useRouter } from '@/i18n/navigation';
import { searchUrl } from './search-url';

interface SearchFormProps {
  query: string;
  person: { id: string; name: string; birthYear: number | null; deathYear: number | null } | null;
  /** Ids of the sources this server can search. */
  sources: string[];
  chosen: string[];
}

/** The search words, whom the search is about and where to look. Submitting puts it all in the address. */
export function SearchForm({ query, person, sources, chosen }: SearchFormProps) {
  const t = useTranslations('research.search');
  const router = useRouter();
  const id = useId();
  const [text, setText] = useState(query);
  const [picked, setPicked] = useState(chosen);
  const [choosing, setChoosing] = useState(false);
  const [pending, startTransition] = useTransition();
  // The first source is searched anyway, so it is not spelled out in the address.
  const inParam = (ids: string[]) => (ids.length === 1 && ids[0] === sources[0] ? undefined : ids.join(','));
  const go = (next: { query?: string; person?: string | null }) =>
    startTransition(() => router.push(searchUrl({ query, person: person?.id, sources: inParam(picked), ...next })));

  return (
    <form
      role="search"
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() && picked.length > 0) go({ query: text });
      }}
    >
      <div className="flex gap-2">
        <Input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={t('query')}
          aria-describedby={`${id}-hint`}
          placeholder={t('placeholder')}
          enterKeyHint="search"
          maxLength={300}
          className="h-10 min-w-0 flex-1"
        />
        <Button type="submit" className="h-10" disabled={!text.trim() || picked.length === 0 || pending}>{t('submit')}</Button>
      </div>
      <p id={`${id}-hint`} className="text-sm text-muted-foreground">{t('hint')}</p>

      {sources.length > 1 && (
        <fieldset className="flex flex-wrap gap-x-5 gap-y-1">
          <legend className="sr-only">{t('sources')}</legend>
          {sources.map((s) => (
            <Label key={s} className="min-h-11 cursor-pointer gap-2 font-normal md:min-h-8">
              <Checkbox
                checked={picked.includes(s)}
                onCheckedChange={(on) => setPicked(sources.filter((x) => (x === s ? on === true : picked.includes(x))))}
              />
              {t(`source.${s as 'web_search'}`)}
            </Label>
          ))}
        </fieldset>
      )}

      {person
        ? (
          <p className="flex min-h-8 items-center gap-1 text-sm">
            <span>{t.rich('about', { person: () => <PersonLink person={person} /> })}</span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t('aboutClear', { name: person.name })} onClick={() => go({ person: null })}>
              <XIcon aria-hidden />
            </Button>
          </p>
        )
        : choosing
          ? (
            <div className="max-w-sm">
              <PersonPicker autoFocus value={null} onChange={(p) => { if (p) go({ person: p.id }); }} />
            </div>
          )
          : <Button type="button" variant="outline" onClick={() => setChoosing(true)}>{t('choosePerson')}</Button>}
    </form>
  );
}
