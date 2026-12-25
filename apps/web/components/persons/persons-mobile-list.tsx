'use client';

import { useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { getCompletenessBreakdown } from '@/lib/persons/completeness';
import type { PersonsFilters } from '@/lib/persons/search-params';
import type { PersonListItem } from '@ancstra/shared';
import { PersonMobileCard } from './person-mobile-card';

interface PersonsMobileListProps {
  data: PersonListItem[];
  sort: PersonsFilters['sort'];
  isChecked: (id: string) => boolean;
  onToggleRow: (id: string) => void;
  selecting: boolean;
}

interface Section {
  letter: string | null;
  people: PersonListItem[];
}

/**
 * Sorted by name, the list is split by the surname's first letter, with a
 * header that sticks while its letter scrolls, as in a phone's contacts.
 * Any other sort is one plain list: letters would only break it up.
 */
function toSections(data: PersonListItem[], byLetter: boolean, locale: string): Section[] {
  if (!byLetter) return [{ letter: null, people: data }];
  const sections: Section[] = [];
  for (const person of data) {
    const first = person.surname.trim().charAt(0).toLocaleUpperCase(locale);
    const letter = /\p{L}/u.test(first) ? first : '#';
    const last = sections.at(-1);
    if (last && last.letter === letter) last.people.push(person);
    else sections.push({ letter, people: [person] });
  }
  return sections;
}

/** "14:05" today, "Mon" this week, "4 Mar" this year, "4 Mar 2023" before. */
function shortWhen(iso: string, locale: string, now: Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const days = (now.getTime() - d.getTime()) / 86_400_000;
  if (days >= 0 && days < 7) return d.toLocaleDateString(locale, { weekday: 'short' });
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  }
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function PersonsMobileList({ data, sort, isChecked, onToggleRow, selecting }: PersonsMobileListProps) {
  const locale = useLocale();
  const t = useTranslations('persons.list');
  const tHeaders = useTranslations('persons.table.headers');
  const sections = useMemo(() => toSections(data, sort === 'name', locale), [data, sort, locale]);

  const trailingFor = (person: PersonListItem) => {
    switch (sort) {
      case 'edited': {
        if (!person.updatedAt) return null;
        const text = shortWhen(person.updatedAt, locale, new Date());
        return text ? { text, label: `${tHeaders('lastEdited')}: ${text}` } : null;
      }
      case 'compl': {
        const total = getCompletenessBreakdown(person).total;
        return { text: `${total}%`, label: `${tHeaders('completeness')}: ${total}%` };
      }
      case 'sources': {
        // The sort already says these are sources; the number is enough.
        const count = person.sourcesCount ?? 0;
        return { text: String(count), label: t('sources', { count }) };
      }
      default:
        return null;
    }
  };

  return (
    // Edge to edge, hairline-separated: a list, not a stack of cards.
    <div className="-mx-3 sm:-mx-4">
      {sections.map((section, i) => (
        <section key={section.letter ?? 'all'} aria-label={section.letter ?? undefined}>
          {section.letter && (
            <h2
              aria-hidden
              className="sticky top-0 z-10 border-b bg-muted px-4 py-1 text-xs font-semibold text-muted-foreground"
            >
              {section.letter}
            </h2>
          )}
          <ul role="list" className={`divide-y border-b ${i === 0 && !section.letter ? 'border-t' : ''}`}>
            {section.people.map((person) => (
              <li key={person.id}>
                <PersonMobileCard
                  person={person}
                  selected={isChecked(person.id)}
                  onToggleSelect={onToggleRow}
                  showSelection={selecting}
                  trailing={trailingFor(person)}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
