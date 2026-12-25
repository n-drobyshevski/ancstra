'use client';

import { IntentPrefetchLink } from '@/components/ui/intent-prefetch-link';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import type { PersonListItem } from '@ancstra/shared';
import { yearLabel } from '@/lib/tree/lifespan';
import { PersonPortrait } from '@/components/photos/person-portrait';
import { PersonName } from './persons-columns';

const SEX_EDGE: Record<string, string> = {
  M: 'bg-[var(--sex-male)]',
  F: 'bg-[var(--sex-female)]',
  U: 'bg-[var(--sex-unknown)]',
};

/** "1948–2020", "b. 1978", "d. 1990" — years only; the record has the dates. */
export function yearsOf(person: PersonListItem, born: string, died: string): string {
  // yearLabel keeps the qualifier: "<1561", ">1900", "~1880".
  const b = yearLabel(person.birthDate);
  const d = yearLabel(person.deathDate);
  if (b && d) return `${b}–${d}`;
  if (b) return `${born} ${b}`;
  if (d) return `${died} ${d}`;
  return '';
}

interface PersonMobileCardProps {
  person: PersonListItem;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  /** Selection mode: the row toggles instead of opening the person. */
  showSelection: boolean;
  /** Right-hand value: whatever the list is sorted by (edited, %, sources). */
  trailing?: { text: string; label: string } | null;
}

/**
 * One person as a list row on phones, like a contacts list: the tree's sex
 * edge, the name, then years and birthplace. The right side shows the value
 * the list is sorted by, as Mail shows the date: nothing when sorted by name
 * or dates, since those are already on the row. No card chrome: the rows are
 * separated by hairlines.
 */
export function PersonMobileCard({
  person,
  selected,
  onToggleSelect,
  showSelection,
  trailing,
}: PersonMobileCardProps) {
  const t = useTranslations('persons.list');
  const tTable = useTranslations('persons.table');
  const tSex = useTranslations('persons.table.sex');
  const tValidation = useTranslations('persons.table.validation');

  const fullName = `${person.givenName} ${person.surname}`.trim();
  const years = yearsOf(person, t('born'), t('died'));
  const isProposed = person.validation === 'proposed';

  const body = (
    <>
      <span
        role="img"
        aria-label={tSex(person.sex)}
        className={cn('w-1 self-stretch shrink-0 rounded-full', SEX_EDGE[person.sex] ?? SEX_EDGE.U)}
      />
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 py-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[15px] leading-snug">
            {fullName ? <PersonName givenName={person.givenName} surname={person.surname} /> : tTable('emDash')}
          </span>
          {isProposed && (
            <Badge
              variant="outline"
              className="shrink-0 border-status-warning-text bg-status-warning-bg text-[10px] text-status-warning-text"
            >
              {tValidation('proposed')}
            </Badge>
          )}
        </span>
        {/* Always two lines, so rows keep one height and an undated
            person reads as undated rather than as a shorter row. */}
        {years || person.birthPlace ? (
          <span className="truncate text-[13px] text-muted-foreground">
            {years && <span className="tabular-nums">{years}</span>}
            {years && person.birthPlace && <span aria-hidden> · </span>}
            {person.birthPlace}
          </span>
        ) : (
          <span className="truncate text-[13px] text-muted-foreground/70">{t('noDates')}</span>
        )}
      </span>
      {/* Before the sort value, which keeps its place at the edge. */}
      <PersonPortrait personId={person.id} className="size-11 self-center" />
      {trailing && (
        <span
          className="shrink-0 self-center text-xs tabular-nums text-muted-foreground"
          aria-label={trailing.label}
          // Edit times are local: the server's timezone may differ.
          suppressHydrationWarning
        >
          {trailing.text}
        </span>
      )}
    </>
  );

  if (showSelection) {
    return (
      <label
        className={cn(
          'flex min-h-16 cursor-pointer items-stretch gap-3 px-4 py-2.5',
          selected && 'bg-accent/60',
        )}
      >
        <span className="flex shrink-0 items-center">
          <Checkbox
            checked={selected}
            onCheckedChange={() => onToggleSelect(person.id)}
            aria-label={
              selected
                ? tTable('deselectPerson', { name: fullName })
                : tTable('selectPerson', { name: fullName })
            }
          />
        </span>
        {body}
      </label>
    );
  }

  return (
    <IntentPrefetchLink
      href={`/persons/${person.id}`}
      className="flex min-h-16 items-stretch gap-3 px-4 py-2.5 outline-none active:bg-accent/60 focus-visible:bg-accent/60"
      style={{ viewTransitionName: `person-${person.id}` }}
    >
      {body}
    </IntentPrefetchLink>
  );
}
