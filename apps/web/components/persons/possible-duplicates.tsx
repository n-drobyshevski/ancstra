'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { formatGenealogicalDate } from '@ancstra/shared/date-display';

interface Match {
  id: string;
  givenName: string;
  surname: string;
  birthDate: string | null;
  deathDate: string | null;
}

interface PossibleDuplicatesProps {
  givenName: string;
  surname: string;
  /** Person being edited; never listed as its own duplicate. */
  excludeId?: string;
}

const MIN_CHARS = 2;
const DEBOUNCE_MS = 350;
const LIMIT = 3;

/**
 * Looks up people already in the tree whose given name and surname both start
 * like the ones being typed. Shows nothing until there is a match, so the
 * common case (a new name) adds no noise to the form.
 */
export function PossibleDuplicates({ givenName, surname, excludeId }: PossibleDuplicatesProps) {
  const t = useTranslations('persons.editor.duplicates');
  const locale = useLocale();
  const [matches, setMatches] = useState<Match[]>([]);

  const given = givenName.trim();
  const sur = surname.trim();
  const ready = given.length >= MIN_CHARS && sur.length >= MIN_CHARS;

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const q = `${given} ${sur}`;
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}&limit=${LIMIT + 1}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data: { persons?: Match[] } = await res.json();
        setMatches((data.persons ?? []).filter((p) => p.id !== excludeId).slice(0, LIMIT));
      } catch {
        // Aborted or offline: the check is advisory, stay quiet.
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [ready, given, sur, excludeId]);

  const visible = ready ? matches : [];
  if (visible.length === 0) return null;

  function lifespan(m: Match): string {
    const birth = formatGenealogicalDate(m.birthDate, locale);
    const death = formatGenealogicalDate(m.deathDate, locale);
    if (!birth && !death) return t('lifespanUnknown');
    return `${birth || '?'} – ${death || ''}`.trimEnd();
  }

  return (
    <section
      aria-labelledby="possible-duplicates-title"
      className="rounded-lg border border-status-warning-text/25 bg-status-warning-bg/60 px-3 py-2.5"
    >
      <h3 id="possible-duplicates-title" className="text-sm font-medium text-status-warning-text">
        {t('title')}
      </h3>
      <p className="mt-0.5 text-xs text-status-warning-text/90">{t('body', { count: visible.length })}</p>
      <ul className="mt-2 divide-y divide-status-warning-text/15">
        {visible.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-3 py-1.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">
                {m.givenName} {m.surname}
              </p>
              <p className="text-xs text-foreground/70 tabular-nums">{lifespan(m)}</p>
            </div>
            <Link
              href={`/persons/${m.id}`}
              className="inline-flex shrink-0 items-center rounded-md px-2 py-1.5 text-sm font-medium text-primary max-md:min-h-11 max-md:px-3 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t('open')}
              <span className="sr-only">
                {' '}
                {m.givenName} {m.surname}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
