'use client';

import { isKnownLiving, type LivingSource } from '@ancstra/shared/living';
import { formatGenealogicalDate } from '@ancstra/shared/date-display';
import { useState, useEffect, useCallback, type ReactNode } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import type { Person, Event as PersonEvent, PersonListItem, TreeData } from '@ancstra/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { BookOpen, Link2, UserPlus, Pencil, Trash2, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { lifespanParts, yearLabel } from '@/lib/tree/lifespan';
import { Linkified } from '@/lib/linkify';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ownWriteHeaders } from '@/lib/live/tab';
import { personDetailCache, type PersonDetailEntry } from '@/lib/tree/person-detail-cache';
import type { RelationType } from '@/components/person-link-dialog';
import { RoleGate } from '@/components/auth/role-gate';
import { PersonPortrait } from '@/components/photos/person-portrait';
import { UnconfirmedBadge } from './unconfirmed-badge';
import { useUnconfirmedActions } from './use-unconfirmed-actions';

/* -------------------------------------------------------------------------- */
/*  usePersonDetail                                                            */
/* -------------------------------------------------------------------------- */

export interface PersonDetailState {
  person: Person | null;
  events: PersonEvent[];
  citationCount: number;
  isLoading: boolean;
}

function entryToState(entry: PersonDetailEntry): PersonDetailState {
  return {
    person: entry.data,
    events: entry.data?.events ?? [],
    citationCount: entry.citationCount,
    isLoading: false,
  };
}

export function usePersonDetail(personId: string): PersonDetailState & { refresh: () => void } {
  const [data, setData] = useState<PersonDetailState>(() => {
    const read = personDetailCache.read(personId);
    return read
      ? entryToState(read.entry)
      : { person: null, events: [], citationCount: 0, isLoading: true };
  });

  // Sync state when personId changes (covers panel re-use across selections).
  // The setData calls here synchronize local state with personDetailCache
  // (an external store with subscribe/read semantics) — allowed per the rule's
  // "subscribe to external state" exception.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    let cancelled = false;
    const read = personDetailCache.read(personId);
    if (read) {
      setData(entryToState(read.entry));
      if (read.isStale) {
        // Background revalidation — subscribe handles the swap.
        void personDetailCache.prefetch(personId);
      }
    } else {
      setData({ person: null, events: [], citationCount: 0, isLoading: true });
      personDetailCache.prefetch(personId).then((entry) => {
        if (!cancelled) setData(entryToState(entry));
      }).catch(() => {
        if (!cancelled) setData((prev) => ({ ...prev, isLoading: false }));
      });
    }

    const unsubscribe = personDetailCache.subscribe(personId, () => {
      const r = personDetailCache.read(personId);
      if (!r || cancelled) return;
      setData(entryToState(r.entry));
      if (r.isStale) {
        // Stale flag was set externally (e.g. window-focus invalidateAll);
        // kick off a background revalidation. Resolution will re-notify with fresh data.
        void personDetailCache.prefetch(personId);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [personId]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const refresh = useCallback(() => {
    personDetailCache.invalidate(personId);
    void personDetailCache.prefetch(personId).then((entry) => setData(entryToState(entry)));
  }, [personId]);

  return { ...data, refresh };
}

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Default English sex labels. Treat as the source-of-truth fallback used by
 * tests and any non-React caller. UI components should resolve labels via
 * `useSexLabel()` so they stay locale-aware.
 */
export const sexLabel = { M: 'Male', F: 'Female', U: 'Unknown' } as const;

export const sexTokens = {
  M: { bg: 'var(--sex-male-bg)', text: 'var(--sex-male)' },
  F: { bg: 'var(--sex-female-bg)', text: 'var(--sex-female)' },
  U: { bg: 'var(--sex-unknown-bg)', text: 'var(--sex-unknown)' },
} as const;

/** Locale-aware lookup for the M/F/U sex label. Mirrors `sexLabel`. */
export function useSexLabel(): Record<'M' | 'F' | 'U', string> {
  const t = useTranslations('persons.table.sex');
  return { M: t('M'), F: t('F'), U: t('U') };
}

export interface LifespanStrings {
  noDates: string;
  ageSuffix: (years: number) => string;
  birthPrefix: (date: string) => string;
  deathPrefix: (date: string) => string;
}

/**
 * Pure computeLifespan \u2014 caller supplies translated strings. Returns
 * "1842 \u2013 1917 \u00b7 75 years" / "1842 \u2013 1917" / "b. 1842" / "d. 1917" / fallback.
 */
export function computeLifespan(
  birthDate: string | null | undefined,
  deathDate: string | null | undefined,
  s: LifespanStrings,
): string {
  if (birthDate && deathDate) {
    const byMatch = birthDate.match(/\b(\d{4})\b/);
    const dyMatch = deathDate.match(/\b(\d{4})\b/);
    if (byMatch && dyMatch) {
      const age = parseInt(dyMatch[1]) - parseInt(byMatch[1]);
      return `${birthDate} \u2013 ${deathDate} \u00b7 ${s.ageSuffix(age)}`;
    }
    return `${birthDate} \u2013 ${deathDate}`;
  }
  if (birthDate) return s.birthPrefix(birthDate);
  if (deathDate) return s.deathPrefix(deathDate);
  return s.noDates;
}

/** Hook wrapper \u2014 pulls translated strings from context and binds the formatter. */
export function useComputeLifespan(): (
  birthDate?: string | null,
  deathDate?: string | null,
) => string {
  const t = useTranslations('tree.detail.lifespan');
  const strings: LifespanStrings = {
    noDates: t('noDates'),
    ageSuffix: (count) => t('ageSuffix', { count }),
    birthPrefix: (date) => t('birthPrefix', { date }),
    deathPrefix: (date) => t('deathPrefix', { date }),
  };
  return (birthDate, deathDate) => computeLifespan(birthDate, deathDate, strings);
}

export function getInitials(givenName: string, surname: string): string {
  return `${givenName[0] ?? ''}${surname[0] ?? ''}`.toUpperCase();
}

/**
 * Format an event type id like "occupation_event" \u2192 "Occupation event".
 * Locale-agnostic fallback. UI surfaces should prefer translated event-type
 * labels where they exist; this is the catch-all.
 */
export function formatEventType(type: string): string {
  return type.charAt(0).toUpperCase() + type.slice(1).replace(/_/g, ' ');
}

/* -------------------------------------------------------------------------- */
/*  Shared visual primitives (match the tree cards)                            */
/* -------------------------------------------------------------------------- */

const sexStripeColor = {
  M: 'var(--sex-male)',
  F: 'var(--sex-female)',
  U: 'var(--sex-unknown)',
} as const;

/** Thin vertical sex mark, the same signal the tree cards use on their left edge. */
export function SexMark({ sex, className }: { sex: 'M' | 'F' | 'U'; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block w-[3px] shrink-0 rounded-full', className ?? 'h-4')}
      style={{ backgroundColor: sexStripeColor[sex] ?? sexStripeColor.U }}
    />
  );
}

/** Given name + surname in small caps, as on the tree cards. */
export function PersonName({ givenName, surname }: { givenName: string; surname: string }) {
  return (
    <>
      <span>{givenName}</span>
      {surname && (
        <>
          {' '}
          <span className="tracking-wide [font-variant-caps:all-small-caps]">{surname}</span>
        </>
      )}
    </>
  );
}

/** "1842–1907" / "1952–" / "b. 1842" — years only, for compact rows. */
export function useYearsLabel(): (p: { birthDate?: string | null; deathDate?: string | null; isLiving: boolean; livingSource?: LivingSource | null }) => string {
  const t = useTranslations('tree.detail.lifespan');
  return (p) => {
    const l = lifespanParts(p.birthDate, p.deathDate, isKnownLiving(p));
    switch (l.kind) {
      case 'range': return `${l.birth}\u2013${l.death}`;
      case 'living': return `${l.birth}\u2013`;
      case 'born': return t('birthPrefix', { date: l.birth });
      case 'died': return t('deathPrefix', { date: l.death });
      default: return '';
    }
  };
}

export function SectionHeading({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 flex h-6 items-center justify-between gap-2">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{children}</h3>
      {action}
    </div>
  );
}

/** Says that someone is unconfirmed, and confirms them. */
function UnconfirmedNotice({ personId }: { personId: string }) {
  const t = useTranslations('tree.unconfirmed');
  const { mark, busy } = useUnconfirmedActions();
  return (
    <div className="mt-1.5 flex items-center gap-2">
      <UnconfirmedBadge />
      <RoleGate permission="person:edit">
        <button
          type="button"
          disabled={busy.has(personId)}
          onClick={() => void mark([personId], false)}
          // The tap area reaches past the text to 44px on phones.
          className="relative rounded-sm text-[13px] font-medium text-primary underline-offset-2 outline-none after:absolute after:-inset-x-3 after:-inset-y-3 hover:underline focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 md:after:hidden"
        >
          {t('confirm')}
        </button>
      </RoleGate>
    </div>
  );
}

/**
 * Header shared by the desktop panel and the mobile sheet: sex stripe, name,
 * one lifespan line (years + age) and one meta line. Full dates and places
 * live in the Vital section below, so nothing is shown twice.
 */
export function PersonHeader({
  person, fullPerson, isLoading, size = 'default', trailing,
}: {
  person: PersonListItem;
  fullPerson: Person | null;
  isLoading: boolean;
  size?: 'default' | 'compact';
  trailing?: ReactNode;
}) {
  const tHeader = useTranslations('tree.detail.header');
  const tLifespan = useTranslations('tree.detail.lifespan');
  const sexLabel = useSexLabel();
  const sex = (fullPerson?.sex ?? person.sex) as 'M' | 'F' | 'U';
  const birthDate = fullPerson?.birthDate ?? person.birthDate;
  const deathDate = fullPerson?.deathDate ?? person.deathDate;
  const isLiving = isKnownLiving(fullPerson ?? person);
  const l = lifespanParts(birthDate, deathDate, isLiving);

  let years = '';
  let age: number | null = null;
  const by = Number.parseInt(yearLabel(birthDate)?.replace(/[~<>]/, '') ?? '', 10);
  const dy = Number.parseInt(yearLabel(deathDate)?.replace(/[~<>]/, '') ?? '', 10);
  switch (l.kind) {
    case 'range':
      years = `${l.birth} \u2013 ${l.death}`;
      if (!Number.isNaN(by) && !Number.isNaN(dy)) age = dy - by;
      break;
    case 'living':
      years = tLifespan('birthPrefix', { date: l.birth });
      if (!Number.isNaN(by)) age = new Date().getFullYear() - by;
      break;
    case 'born': years = tLifespan('birthPrefix', { date: l.birth }); break;
    case 'died': years = tLifespan('deathPrefix', { date: l.death }); break;
    default: years = tLifespan('noDates');
  }

  const meta = [sexLabel[sex], isLiving ? tHeader('livingBadge') : null].filter(Boolean).join(' \u00b7 ');
  const compact = size === 'compact';

  return (
    <div className="flex min-w-0 items-start gap-3">
      <SexMark sex={sex} className={compact ? 'mt-0.5 h-9' : 'mt-1 h-11'} />
      <div className="min-w-0 flex-1">
        <h2
          className={cn('truncate font-semibold leading-tight', compact ? 'text-base' : 'text-[17px]')}
          title={`${person.givenName} ${person.surname}`.trim()}
        >
          <PersonName givenName={person.givenName} surname={person.surname} />
        </h2>
        {isLoading && !fullPerson ? (
          <Skeleton className="mt-1.5 h-3.5 w-36" />
        ) : (
          <p className="mt-0.5 truncate text-[13px] tabular-nums text-muted-foreground">
            {years}
            {age !== null && age >= 0 && (
              <span>{' \u00b7 '}{tLifespan('ageSuffix', { count: age })}</span>
            )}
            <span className="text-muted-foreground/70">{' \u00b7 '}{meta}</span>
          </p>
        )}
        {(fullPerson?.unconfirmed ?? person.unconfirmed) && <UnconfirmedNotice personId={person.id} />}
      </div>
      {/* On the right, so the name doesn't jump when the picture arrives. */}
      <PersonPortrait personId={person.id} className={compact ? 'size-10' : 'size-12'} />
      {trailing}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  DetailFamily                                                               */
/* -------------------------------------------------------------------------- */


type SpouseRow = { kind: 'spouse'; person: PersonListItem; familyId: string };
type ParentRow = { kind: 'parent'; person: PersonListItem; familyId: string; slot: 'partner1' | 'partner2' };
type ChildRow = { kind: 'child'; person: PersonListItem; familyId: string };
type SiblingRow = { kind: 'sibling'; person: PersonListItem; familyId: string };
type FamilyRow = SpouseRow | ParentRow | ChildRow | SiblingRow;

function birthKey(p: PersonListItem): number {
  const y = Number.parseInt(yearLabel(p.birthDate)?.replace(/[~<>]/, '') ?? '', 10);
  return Number.isNaN(y) ? Number.POSITIVE_INFINITY : y;
}
const byBirth = (a: { person: PersonListItem }, b: { person: PersonListItem }) =>
  birthKey(a.person) - birthKey(b.person);

type AddItem = { kind: 'create' | 'link'; relation: RelationType; label: string };

function AddMenu({ items, label, onAddRelation }: {
  items: AddItem[];
  label: string;
  onAddRelation: (kind: 'create' | 'link', relation: RelationType) => void;
}) {
  if (items.length === 0) return null;
  return (
    <RoleGate permission="family:create">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Plus className="size-3" aria-hidden />
            {label}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {items.map((it) => (
            <DropdownMenuItem key={`${it.kind}-${it.relation}`} onSelect={() => onAddRelation(it.kind, it.relation)}>
              {it.kind === 'link' ? <Link2 /> : <UserPlus />}
              {it.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </RoleGate>
  );
}

export function DetailFamily({
  person, treeData, onFocusNode, editMode = false, onAddRelation, onMutated,
}: {
  person: PersonListItem;
  treeData: TreeData;
  onFocusNode: (personId: string) => void;
  /** When true (and onAddRelation is provided), show add menus and remove buttons. */
  editMode?: boolean;
  onAddRelation?: (kind: 'create' | 'link', relation: RelationType) => void;
  /** Called after a remove succeeds — parent should refresh data (cache invalidate + router.refresh). */
  onMutated?: () => void;
}) {
  const { families, childLinks, persons } = treeData;
  const personMap = new Map(persons.map((p) => [p.id, p]));

  const t = useTranslations('tree.detail.family');
  const tLabels = useTranslations('tree.detail.family.labels');
  const tAdd = useTranslations('tree.detail.family.addButtons');
  const tRowActions = useTranslations('tree.detail.family.rowActions');
  const tRemove = useTranslations('tree.detail.family.remove');
  const tDialog = useTranslations('tree.detail.family.removeDialog');
  const yearsOf = useYearsLabel();
  const [pendingRemove, setPendingRemove] = useState<FamilyRow | null>(null);
  const [removing, setRemoving] = useState(false);

  // Partners (with familyId)
  const spouseRows: SpouseRow[] = [];
  for (const fam of families) {
    if (fam.partner1Id === person.id && fam.partner2Id) {
      const s = personMap.get(fam.partner2Id); if (s) spouseRows.push({ kind: 'spouse', person: s, familyId: fam.id });
    } else if (fam.partner2Id === person.id && fam.partner1Id) {
      const s = personMap.get(fam.partner1Id); if (s) spouseRows.push({ kind: 'spouse', person: s, familyId: fam.id });
    }
  }

  // Parents (with familyId + slot)
  const parentRows: ParentRow[] = [];
  const childFamIds = childLinks.filter((cl) => cl.personId === person.id).map((cl) => cl.familyId);
  const seenParentIds = new Set<string>();
  for (const famId of childFamIds) {
    const fam = families.find((f) => f.id === famId);
    if (!fam) continue;
    for (const slot of ['partner1', 'partner2'] as const) {
      const pid = slot === 'partner1' ? fam.partner1Id : fam.partner2Id;
      if (!pid || seenParentIds.has(pid)) continue;
      const p = personMap.get(pid);
      if (p) { parentRows.push({ kind: 'parent', person: p, familyId: fam.id, slot }); seenParentIds.add(p.id); }
    }
  }
  // Mother first, then father, then unknown — the order the tree uses.
  const parentRank = (p: PersonListItem) => (p.sex === 'F' ? 0 : p.sex === 'M' ? 1 : 2);
  parentRows.sort((a, b) => parentRank(a.person) - parentRank(b.person));

  // Children (deduped across partner families), eldest first
  const childRows: ChildRow[] = [];
  const seenChildIds = new Set<string>();
  const partnerFamIds = families.filter((f) => f.partner1Id === person.id || f.partner2Id === person.id).map((f) => f.id);
  for (const famId of partnerFamIds) {
    for (const k of childLinks.filter((cl) => cl.familyId === famId)) {
      if (seenChildIds.has(k.personId)) continue;
      const c = personMap.get(k.personId);
      if (c) { childRows.push({ kind: 'child', person: c, familyId: famId }); seenChildIds.add(c.id); }
    }
  }
  childRows.sort(byBirth);

  // Siblings — other children of any of person's parent families, eldest first
  const siblingRows: SiblingRow[] = [];
  const seenSiblingIds = new Set<string>();
  for (const famId of childFamIds) {
    for (const k of childLinks.filter((cl) => cl.familyId === famId)) {
      if (k.personId === person.id || seenSiblingIds.has(k.personId)) continue;
      const s = personMap.get(k.personId);
      if (s) { siblingRows.push({ kind: 'sibling', person: s, familyId: famId }); seenSiblingIds.add(s.id); }
    }
  }
  siblingRows.sort(byBirth);

  const editable = editMode && !!onAddRelation;
  const hasFather = parentRows.some((r) => r.person.sex === 'M');
  const hasMother = parentRows.some((r) => r.person.sex === 'F');
  const parentsFull = parentRows.length >= 2;

  if (
    !editable &&
    spouseRows.length === 0 &&
    parentRows.length === 0 &&
    childRows.length === 0 &&
    siblingRows.length === 0
  ) {
    return (
      <section className="border-b px-4 py-4">
        <SectionHeading>{t('heading')}</SectionHeading>
        <p className="text-sm text-muted-foreground">{t('noRelationships')}</p>
      </section>
    );
  }

  const nameOf = (p: PersonListItem) => `${p.givenName} ${p.surname}`.trim();
  const familyOf = (id: string) => families.find((f) => f.id === id);
  const kidsOf = (familyId: string) => childLinks.filter((cl) => cl.familyId === familyId);

  /** What removing this link actually changes, spelled out for the dialog. */
  function describeRemoval(row: FamilyRow): { title: string; description: string } {
    const name = nameOf(row.person);
    const self = nameOf(person);
    const fam = familyOf(row.familyId);
    switch (row.kind) {
      case 'spouse': {
        const count = kidsOf(row.familyId).length;
        return {
          title: tDialog('spouseTitle', { name }),
          description: tDialog('spouseDescription', { count }),
        };
      }
      case 'parent': {
        const siblings = kidsOf(row.familyId).filter((cl) => cl.personId !== person.id).length;
        return {
          title: tDialog('parentTitle', { name }),
          description: tDialog('parentDescription', { name, self, count: siblings }),
        };
      }
      case 'child': {
        const coParentId = fam ? (fam.partner1Id === person.id ? fam.partner2Id : fam.partner1Id) : null;
        const coParent = coParentId ? personMap.get(coParentId) : undefined;
        return {
          title: tDialog('childTitle', { name }),
          description: coParent
            ? tDialog('childDescriptionCouple', { name, self, other: nameOf(coParent) })
            : tDialog('childDescription', { name, self }),
        };
      }
      case 'sibling': {
        const parents = [fam?.partner1Id, fam?.partner2Id]
          .map((id) => (id ? personMap.get(id) : undefined))
          .filter((p): p is PersonListItem => !!p)
          .map(nameOf);
        return {
          title: tDialog('siblingTitle', { name }),
          description: parents.length > 0
            ? tDialog('siblingDescriptionParents', { name, parents: parents.join(' & ') })
            : tDialog('siblingDescription', { name }),
        };
      }
    }
  }

  async function performRemove(row: FamilyRow) {
    setRemoving(true);
    let res: Response;
    try {
      if (row.kind === 'spouse') {
        const hasKids = kidsOf(row.familyId).length > 0;
        res = await fetch(`/api/families/${row.familyId}${hasKids ? '?withChildren=true' : ''}`, { method: 'DELETE', headers: ownWriteHeaders() });
      } else if (row.kind === 'parent') {
        const body = row.slot === 'partner1' ? { partner1Id: null } : { partner2Id: null };
        res = await fetch(`/api/families/${row.familyId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
          body: JSON.stringify(body),
        });
      } else {
        // child or sibling — same endpoint shape
        res = await fetch(`/api/families/${row.familyId}/children/${row.person.id}`, { method: 'DELETE', headers: ownWriteHeaders() });
      }
    } catch {
      setRemoving(false);
      toast.error(tRemove('networkError'));
      return;
    }
    setRemoving(false);
    setPendingRemove(null);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      toast.error(data.error || tRemove('failed'));
      return;
    }
    toast.success(tRemove('success', { name: nameOf(row.person) }));
    onMutated?.();
  }

  const roleLabel = (row: FamilyRow): string | null => {
    if (row.kind !== 'parent') return null;
    if (row.person.sex === 'F') return tLabels('mother');
    if (row.person.sex === 'M') return tLabels('father');
    return tLabels('parent');
  };

  function PersonLine({ row }: { row: FamilyRow }) {
    const p = row.person;
    const years = yearsOf(p);
    const role = roleLabel(row);
    return (
      <li className="group flex h-8 items-center gap-2.5">
        <SexMark sex={p.sex} />
        <button
          type="button"
          onPointerEnter={() => { void personDetailCache.prefetch(p.id); }}
          onPointerDown={() => { void personDetailCache.prefetch(p.id); }}
          onFocus={() => { void personDetailCache.prefetch(p.id); }}
          onClick={() => onFocusNode(p.id)}
          className="min-w-0 flex-1 truncate text-left text-sm text-foreground underline-offset-4 hover:underline"
          title={nameOf(p)}
        >
          <PersonName givenName={p.givenName} surname={p.surname} />
        </button>
        {role && <span className="shrink-0 text-xs text-muted-foreground">{role}</span>}
        {years && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{years}</span>}
        {editable && (
          <RoleGate permission={row.kind === 'spouse' ? 'family:delete' : 'family:edit'}>
            <button
              type="button"
              onClick={() => setPendingRemove(row)}
              className="shrink-0 rounded p-1 text-muted-foreground opacity-60 hover:bg-destructive/10 hover:text-destructive hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100"
              title={tRowActions('removeTitle', { name: p.givenName })}
              aria-label={tRowActions('removeAria', { fullName: nameOf(p) })}
            >
              <Trash2 className="size-3.5" />
            </button>
          </RoleGate>
        )}
      </li>
    );
  }

  const groups: { key: string; label: string; rows: FamilyRow[]; add: AddItem[] }[] = [
    {
      key: 'parents',
      label: tLabels('parents'),
      rows: parentRows,
      add: parentsFull ? [] : [
        ...(!hasMother ? [
          { kind: 'link' as const, relation: 'mother' as const, label: tAdd('linkMother') },
          { kind: 'create' as const, relation: 'mother' as const, label: tAdd('mother') },
        ] : []),
        ...(!hasFather ? [
          { kind: 'link' as const, relation: 'father' as const, label: tAdd('linkFather') },
          { kind: 'create' as const, relation: 'father' as const, label: tAdd('father') },
        ] : []),
      ],
    },
    {
      key: 'spouses',
      label: tLabels('spouses'),
      rows: spouseRows,
      add: [
        { kind: 'link', relation: 'spouse', label: tAdd('linkExisting') },
        { kind: 'create', relation: 'spouse', label: tAdd('new') },
      ],
    },
    {
      key: 'children',
      label: tLabels('children'),
      rows: childRows,
      add: [
        { kind: 'link', relation: 'child', label: tAdd('linkExisting') },
        { kind: 'create', relation: 'child', label: tAdd('new') },
      ],
    },
    {
      key: 'siblings',
      label: tLabels('siblings'),
      rows: siblingRows,
      add: [
        { kind: 'link', relation: 'sibling', label: tAdd('linkExisting') },
        { kind: 'create', relation: 'sibling', label: tAdd('new') },
      ],
    },
  ];

  const removal = pendingRemove ? describeRemoval(pendingRemove) : null;

  return (
    <section className="border-b px-4 py-4">
      <SectionHeading>{t('heading')}</SectionHeading>
      <div className="space-y-3">
        {groups.map((g) => {
          if (g.rows.length === 0 && !editable) return null;
          return (
            <div key={g.key}>
              <div className="flex h-6 items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  {g.label}
                  {g.rows.length > 1 && <span className="ml-1 tabular-nums opacity-70">{g.rows.length}</span>}
                </span>
                {editable && (
                  <AddMenu items={g.add} label={tAdd('add')} onAddRelation={onAddRelation!} />
                )}
              </div>
              {g.rows.length > 0 ? (
                <ul>{g.rows.map((row) => <PersonLine key={`${row.kind}-${row.person.id}`} row={row} />)}</ul>
              ) : (
                <p className="py-1 text-xs text-muted-foreground/70">{t('none')}</p>
              )}
            </div>
          );
        })}
      </div>

      <AlertDialog open={pendingRemove !== null} onOpenChange={(o) => { if (!o && !removing) setPendingRemove(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{removal?.title}</AlertDialogTitle>
            <AlertDialogDescription>{removal?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>{tDialog('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={removing}
              variant="destructive"
              onClick={(e) => {
                e.preventDefault();
                if (pendingRemove) void performRemove(pendingRemove);
              }}
            >
              {tDialog('confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  DetailTimeline                                                             */
/* -------------------------------------------------------------------------- */

interface TimelineItem {
  type: string;
  date: string | null;
  place: string | null;
  isPrimary: boolean;
  /** Underlying event row (only set for non-primary timeline items so they can be edited/removed). */
  event?: PersonEvent;
}

export function DetailTimeline({
  events, person, isLoading, editMode = false, onAddEvent, onEditEvent, onMutated,
}: {
  events: PersonEvent[];
  person: PersonListItem;
  isLoading: boolean;
  /** When true (and onAddEvent is provided), render an "+ Add event" affordance. */
  editMode?: boolean;
  onAddEvent?: () => void;
  /** Open the edit dialog for an existing event. Required to expose the per-row pencil icon. */
  onEditEvent?: (event: PersonEvent) => void;
  /** Called after a delete succeeds — parent should refresh data. */
  onMutated?: () => void;
}) {
  const t = useTranslations('tree.detail.timeline');
  const tTypes = useTranslations('tree.detail.timeline.types');
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PersonEvent | null>(null);
  const [deleting, setDeleting] = useState(false);
  const typeLabel = (type: string) => {
    const key = type.toLowerCase() as Parameters<typeof tTypes>[0];
    return tTypes.has(key) ? tTypes(key) : formatEventType(type);
  };

  if (isLoading) {
    return (
      <div className="border-b p-4 space-y-2">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-3 w-36" />
      </div>
    );
  }

  // Build timeline items
  const items: TimelineItem[] = [];

  if (person.birthDate) {
    items.push({ type: t('birth'), date: person.birthDate, place: null, isPrimary: true });
  }

  for (const ev of events) {
    const evType = ev.eventType.toLowerCase();
    if (evType === 'birth' || evType === 'death') continue;
    items.push({
      type: typeLabel(ev.eventType),
      date: ev.dateOriginal,
      place: ev.placeText,
      isPrimary: false,
      event: ev,
    });
  }

  if (person.deathDate) {
    items.push({ type: t('death'), date: person.deathDate, place: null, isPrimary: true });
  }

  const editable = editMode && !!onAddEvent;
  const canEditRow = editMode && !!onEditEvent;

  // Hide the section entirely when there are no events AND we're not in edit
  // mode \u2014 preserves the original "stay quiet when empty" behavior. In edit
  // mode the section always renders so the add button is reachable.
  if (items.length === 0 && !editable) return null;

  const visible = expanded ? items : items.slice(0, 6);
  const hasMore = items.length > 6 && !expanded;

  async function handleDeleteEvent(ev: PersonEvent) {
    setDeleting(true);
    try {
      const res = await fetch(`/api/events/${ev.id}`, { method: 'DELETE', headers: ownWriteHeaders() });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || t('deleteFailed'));
        return;
      }
      toast.success(t('deleteSuccess'));
      setPendingDelete(null);
      onMutated?.();
    } catch {
      toast.error(t('networkError'));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section className="border-b px-4 py-4">
      <SectionHeading
        action={editable ? (
          <RoleGate permission="event:create">
            <button
              type="button"
              onClick={onAddEvent}
              className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Plus className="size-3" aria-hidden /> {t('addEvent')}
            </button>
          </RoleGate>
        ) : undefined}
      >
        {t('heading')}
      </SectionHeading>
      {items.length > 0 ? (
        <>
          <ol>
            {visible.map((item, i) => {
              const year = yearLabel(item.date);
              return (
                <li key={item.event?.id ?? `${item.type}-${i}`} className="group grid grid-cols-[3rem_1fr_auto] items-baseline gap-x-3 py-1.5">
                  <span className="text-xs tabular-nums text-muted-foreground">{year ?? '\u2014'}</span>
                  <div className="min-w-0">
                    <div className={cn('text-sm', item.isPrimary && 'font-medium')}>{item.type}</div>
                    {(item.date || item.place) ? (
                      <div className="truncate text-xs text-muted-foreground" title={[item.date, item.place].filter(Boolean).join(' \u00b7 ')}>
                        {[item.date && item.date !== year ? formatGenealogicalDate(item.date, locale) : null, item.place].filter(Boolean).join(' \u00b7 ')}
                      </div>
                    ) : (
                      <div className="text-xs text-muted-foreground/70">{t('noDetails')}</div>
                    )}
                  </div>
                  {/* Edit/Delete only for real (non-primary) event rows in edit mode.
                      Birth/Death are derived from vital info and are edited there. */}
                  {canEditRow && item.event ? (
                    <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100 focus-within:opacity-100">
                      <RoleGate permission="event:edit">
                        <button
                          type="button"
                          onClick={() => onEditEvent!(item.event!)}
                          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                          title={t('editTitle')}
                          aria-label={t('editAria', { type: item.type })}
                        >
                          <Pencil className="size-3.5" />
                        </button>
                      </RoleGate>
                      <RoleGate permission="event:delete">
                        <button
                          type="button"
                          onClick={() => setPendingDelete(item.event!)}
                          className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          title={t('deleteTitle')}
                          aria-label={t('deleteAria', { type: item.type })}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </RoleGate>
                    </div>
                  ) : <span />}
                </li>
              );
            })}
          </ol>
          {hasMore && (
            <button
              className="mt-1 text-xs text-primary hover:underline"
              onClick={() => setExpanded(true)}
            >
              {t('showAll', { count: items.length })}
            </button>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t('noEvents')}</p>
      )}

      <AlertDialog open={pendingDelete !== null} onOpenChange={(o) => { if (!o && !deleting) setPendingDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingDelete ? t('deleteConfirm', { type: typeLabel(pendingDelete.eventType).toLowerCase() }) : ''}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete ? [pendingDelete.dateOriginal, pendingDelete.placeText].filter(Boolean).join(' \u00b7 ') || t('noDetails') : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              variant="destructive"
              onClick={(e) => {
                e.preventDefault();
                if (pendingDelete) void handleDeleteEvent(pendingDelete);
              }}
            >
              {t('deleteTitle')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  DetailSources                                                              */
/* -------------------------------------------------------------------------- */

export function DetailSources({
  personId, citationCount, isLoading,
}: {
  personId: string;
  citationCount: number;
  isLoading: boolean;
}) {
  const t = useTranslations('tree.detail.sources');
  if (isLoading) {
    return (
      <div className="p-4">
        <Skeleton className="h-4 w-32" />
      </div>
    );
  }

  return (
    <section className="px-4 py-4">
      <SectionHeading>{t('heading')}</SectionHeading>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className={cn('inline-flex items-center gap-1.5', citationCount === 0 ? 'text-muted-foreground' : '')}>
          <BookOpen className="size-3.5 text-muted-foreground" aria-hidden />
          {t('count', { count: citationCount })}
        </span>
        <Link
          href={`/persons/${personId}?view=record`}
          className="shrink-0 text-xs text-primary hover:underline"
        >
          {citationCount === 0 ? t('addSource') : t('viewAll')}
        </Link>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  DetailVitalInfoReadOnly  (mobile / read-only variant)                     */
/* -------------------------------------------------------------------------- */

/** One fact row: label column, then a value line and an optional place line. */
export function VitalRow({ label, value, place }: { label: string; value: ReactNode; place?: ReactNode }) {
  return (
    <div className="grid grid-cols-[4rem_1fr] items-baseline gap-x-3 py-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 space-y-0.5">
        <div className="text-sm font-medium">{value}</div>
        {place && <div className="text-sm text-muted-foreground">{place}</div>}
      </dd>
    </div>
  );
}

export function VitalSkeleton() {
  return (
    <section className="border-b px-4 py-4 space-y-3">
      <Skeleton className="h-3 w-20" />
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-3 w-32" />
    </section>
  );
}

export function DetailVitalInfoReadOnly({
  fullPerson, isLoading,
}: {
  fullPerson: Person | null;
  isLoading: boolean;
}) {
  const t = useTranslations('tree.detail.vital');
  const locale = useLocale();
  if (isLoading) return <VitalSkeleton />;
  if (!fullPerson) return null;

  const unknown = <span className="font-normal text-muted-foreground/70">{t('unknown')}</span>;

  return (
    <section className="border-b px-4 py-4">
      <SectionHeading>{t('heading')}</SectionHeading>
      <dl>
        <VitalRow label={t('born')} value={fullPerson.birthDate ? formatGenealogicalDate(fullPerson.birthDate, locale) : unknown} place={fullPerson.birthPlace} />
        {!fullPerson.isLiving && (
          <VitalRow label={t('died')} value={fullPerson.deathDate ? formatGenealogicalDate(fullPerson.deathDate, locale) : unknown} place={fullPerson.deathPlace} />
        )}
      </dl>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  DetailNotesReadOnly  (mobile / read-only variant)                         */
/* -------------------------------------------------------------------------- */

export function DetailNotesReadOnly({
  notes, isLoading,
}: {
  notes: string | null | undefined;
  isLoading: boolean;
}) {
  const t = useTranslations('tree.detail.notes');
  const [showFull, setShowFull] = useState(false);
  const text = notes ?? '';

  if (isLoading) {
    return (
      <div className="border-b p-4">
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-2/3 mt-1" />
      </div>
    );
  }

  if (!text) return null;

  const isLong = text.length > 150;

  return (
    <div className="border-b p-4">
      <SectionHeading>{t('heading')}</SectionHeading>
      <div className={`whitespace-pre-wrap break-words text-sm text-muted-foreground ${!showFull && isLong ? 'line-clamp-3' : ''}`}>
        <Linkified text={text} />
      </div>
      {isLong && !showFull && (
        <button
          className="text-xs text-primary mt-1 hover:underline"
          onClick={() => setShowFull(true)}
        >
          {t('more')}
        </button>
      )}
    </div>
  );
}
