'use client';

import { isKnownLiving } from '@ancstra/shared/living';
import { useDeferredValue, useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Check, EllipsisVertical, FileText, Link2, Network, Search, Trash2 } from 'lucide-react';
import type { PersonListItem, TreeData } from '@ancstra/shared';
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
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { PersonLinkDialog, type RelationType } from '@/components/person-link-dialog';
import { useHasPermission } from '@/lib/auth/use-has-permission';
import { lifespanParts } from '@/lib/tree/lifespan';
import {
  groupUnconfirmed,
  searchUnconfirmed,
  type KnownRelatives,
  type UnconfirmedPerson,
  type UnlinkedFamily,
} from '@/lib/tree/unconfirmed';
import { cn } from '@/lib/utils';
import { useUnconfirmedActions } from './use-unconfirmed-actions';

const RELATIONS: RelationType[] = ['father', 'mother', 'spouse', 'child', 'sibling'];
const RELATIVE_KINDS: (keyof KnownRelatives)[] = ['parents', 'partners', 'siblings', 'children'];
/** Names listed per kind of relative before "+3". */
const NAMES_SHOWN = 2;

// 44px targets on phones, the toolbar's size with a mouse.
const ACTION = 'h-11 gap-1.5 px-3 text-sm md:h-8 md:px-2.5 md:text-xs';
const ICON_ACTION = 'size-11 md:size-8';

const nameOf = (p: PersonListItem) => `${p.givenName} ${p.surname}`.trim();

function Empty({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="max-w-md space-y-2 text-center">
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
    </div>
  );
}

/** In place of the graph when everyone unconfirmed, if anyone, is on the tree already. */
export function UnconfirmedGraphEmpty({ treeData }: { treeData: TreeData }) {
  const t = useTranslations('tree.unconfirmed');
  const canEdit = useHasPermission('person:edit');
  return treeData.persons.some((p) => p.unconfirmed)
    ? <Empty title={t('view.emptyTitle')} hint={t('view.emptyHint')} />
    : <Empty title={t('emptyTitle')} hint={t(canEdit ? 'emptyHint' : 'emptyHintViewer')} />;
}

interface TreeUnconfirmedProps {
  treeData: TreeData;
  selectedId: string | null;
  onSelect: (personId: string) => void;
  onSeeOnTree: (personId: string) => void;
}

/**
 * Everyone who isn't confirmed yet, by family, with what can be done about
 * them: link them to someone in the tree, confirm them, or remove them.
 */
export function TreeUnconfirmed({ treeData, selectedId, onSelect, onSeeOnTree }: TreeUnconfirmedProps) {
  const t = useTranslations('tree.unconfirmed');
  const tMenu = useTranslations('tree.contextMenu');
  const canEdit = useHasPermission('person:edit');
  const canLink = useHasPermission('family:create');
  const canRemove = useHasPermission('person:delete');
  const { busy, mark, remove, reload } = useUnconfirmedActions();
  const [query, setQuery] = useState('');
  const search = useDeferredValue(query);
  const [linking, setLinking] = useState<{ person: PersonListItem; relation: RelationType } | null>(null);
  const [removing, setRemoving] = useState<PersonListItem[] | null>(null);

  const all = useMemo(() => groupUnconfirmed(treeData), [treeData]);
  const groups = useMemo(() => searchUnconfirmed(all, search), [all, search]);
  const hidden = all.total - all.linked.length;

  const years = (p: PersonListItem) => {
    const l = lifespanParts(p.birthDate, p.deathDate, isKnownLiving(p));
    switch (l.kind) {
      case 'range': return `${l.birth} – ${l.death}`;
      case 'living':
      case 'born': return t('born', { year: l.birth });
      case 'died': return t('died', { year: l.death });
      default: return null;
    }
  };

  const relativesText = (relatives: KnownRelatives) =>
    RELATIVE_KINDS.flatMap((kind) => {
      const list = relatives[kind];
      if (list.length === 0) return [];
      const names = list.slice(0, NAMES_SHOWN).map((p) => p.givenName || p.surname || tMenu('unnamed')).join(', ');
      const more = list.length > NAMES_SHOWN ? ` +${list.length - NAMES_SHOWN}` : '';
      return `${t(`relatives.${kind}`, { count: list.length })}: ${names}${more}`;
    }).join(' · ');

  const row = ({ person, relatives }: UnconfirmedPerson) => {
    const name = nameOf(person) || tMenu('unnamed');
    const facts = [years(person), person.birthPlace].filter(Boolean).join(' · ');
    const related = relativesText(relatives);
    const waiting = busy.has(person.id);
    return (
      <li
        key={person.id}
        className={cn(
          'flex flex-col gap-2 px-4 py-3 @2xl:flex-row @2xl:items-center @2xl:gap-4 @2xl:py-2',
          selectedId === person.id && 'bg-accent',
        )}
      >
        <button
          type="button"
          onClick={() => onSelect(person.id)}
          aria-current={selectedId === person.id || undefined}
          className="min-w-0 flex-1 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring [&:hover_span:first-child]:underline"
        >
          <span className="block truncate text-sm font-medium underline-offset-2">{name}</span>
          {facts && <span className="block truncate text-[13px] text-muted-foreground tabular-nums">{facts}</span>}
          {related && <span className="block truncate text-[13px] text-muted-foreground" title={related}>{related}</span>}
        </button>
        <div className="flex shrink-0 items-center gap-1.5">
          {canLink && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className={ACTION} disabled={waiting} aria-label={t('linkAria', { name })}>
                  <Link2 className="size-3.5" aria-hidden />
                  {t('link')}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuLabel>{t('linkQuestion')}</DropdownMenuLabel>
                {RELATIONS.map((relation) => (
                  <DropdownMenuItem key={relation} className="max-md:min-h-11" onSelect={() => setLinking({ person, relation })}>
                    {tMenu(`relations.${relation}`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {canEdit && (
            <Button
              variant="outline"
              className={ACTION}
              disabled={waiting}
              onClick={() => void mark([person.id], false)}
              aria-label={t('confirmAria', { name })}
            >
              <Check className="size-3.5" aria-hidden />
              {t('confirm')}
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className={ICON_ACTION} disabled={waiting} aria-label={t('moreAria', { name })}>
                <EllipsisVertical className="size-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuItem className="max-md:min-h-11" onSelect={() => onSeeOnTree(person.id)}>
                <Network aria-hidden />
                {t('seeOnTree')}
              </DropdownMenuItem>
              <DropdownMenuItem className="max-md:min-h-11" asChild>
                <Link href={`/persons/${person.id}`}>
                  <FileText aria-hidden />
                  {t('openPage')}
                </Link>
              </DropdownMenuItem>
              {canRemove && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" className="max-md:min-h-11" onSelect={() => setRemoving([person])}>
                    <Trash2 aria-hidden />
                    {t('remove')}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </li>
    );
  };

  const familyTitle = (f: UnlinkedFamily) => f.surnames.join(', ') || t('noSurname');

  const family = (f: UnlinkedFamily) => {
    const people = f.members.map((m) => m.person);
    const title = familyTitle(f);
    const waiting = people.some((p) => busy.has(p.id));
    const span = f.years && (f.years.from === f.years.to ? `${f.years.from}` : `${f.years.from} – ${f.years.to}`);
    return (
      // Off-screen families are skipped when drawing: a big import has hundreds.
      <li key={people[0]!.id} className="overflow-hidden rounded-md border bg-card [contain-intrinsic-size:auto_300px] [content-visibility:auto]">
        <div className="flex flex-col gap-2 border-b bg-muted/40 px-4 py-2.5 @2xl:flex-row @2xl:items-center">
          <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">
            {title}
            <span className="ml-2 font-normal text-muted-foreground tabular-nums">
              {[t('people', { count: people.length }), span].filter(Boolean).join(' · ')}
            </span>
          </h3>
          {(canEdit || canRemove) && (
            <div className="flex shrink-0 items-center gap-1.5">
              {canEdit && (
                <Button
                  variant="outline"
                  className={ACTION}
                  disabled={waiting}
                  onClick={() => void mark(people.map((p) => p.id), false)}
                  aria-label={t('confirmFamilyAria', { name: title, count: people.length })}
                >
                  <Check className="size-3.5" aria-hidden />
                  {t('confirmAll')}
                </Button>
              )}
              {canRemove && (
                <Button
                  variant="ghost"
                  className={cn(ACTION, 'text-destructive hover:text-destructive')}
                  disabled={waiting}
                  onClick={() => setRemoving(people)}
                  aria-label={t('removeFamilyAria', { name: title, count: people.length })}
                >
                  <Trash2 className="size-3.5" aria-hidden />
                  {t('removeAll')}
                </Button>
              )}
            </div>
          )}
        </div>
        <ul className="divide-y">{f.members.map(row)}</ul>
      </li>
    );
  };

  if (all.total === 0) {
    return <Empty title={t('emptyTitle')} hint={t(canEdit ? 'emptyHint' : 'emptyHintViewer')} />;
  }

  const section = (id: string, title: string, count: number, hint: string, children: React.ReactNode) => (
    <section aria-labelledby={id} className="space-y-2">
      <div>
        <h2 id={id} className="text-sm font-semibold">
          {title} <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
        </h2>
        <p className="text-[13px] text-muted-foreground">{hint}</p>
      </div>
      {children}
    </section>
  );
  const plainList = (people: UnconfirmedPerson[]) => (
    <ul className="divide-y overflow-hidden rounded-md border bg-card">{people.map(row)}</ul>
  );

  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="mx-auto max-w-4xl space-y-6 p-4 pb-24 md:pb-8">
        <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-center">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            {t('summary', { total: all.total, hidden })}
          </p>
          <div className="relative @2xl:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchPlaceholder')}
              autoComplete="off"
              // 16px text on phones: iOS Safari zooms the page into smaller inputs.
              className="h-11 w-full rounded-md border bg-background pl-9 pr-3 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring md:h-9 md:text-sm"
            />
          </div>
        </div>

        {groups.total === 0 && (
          <p className="py-8 text-center text-sm text-muted-foreground" role="status">{t('noMatches', { query: search.trim() })}</p>
        )}
        {groups.linked.length > 0 &&
          section('unconfirmed-linked', t('linkedTitle'), groups.linked.length, t('linkedHint'), plainList(groups.linked))}
        {groups.families.length > 0 &&
          section(
            'unconfirmed-families',
            t('familiesTitle'),
            groups.families.length,
            t('familiesHint'),
            <ul className="space-y-4">{groups.families.map(family)}</ul>,
          )}
        {groups.singles.length > 0 &&
          section('unconfirmed-singles', t('singlesTitle'), groups.singles.length, t('singlesHint'), plainList(groups.singles))}
      </div>

      {linking && (
        <PersonLinkDialog
          open
          onOpenChange={(open) => { if (!open) setLinking(null); }}
          personId={linking.person.id}
          personName={nameOf(linking.person)}
          personSex={linking.person.sex}
          relationType={linking.relation}
          onLinked={() => { setLinking(null); reload(); }}
          successAction={{ label: t('seeOnTree'), onClick: () => onSeeOnTree(linking.person.id) }}
        />
      )}

      <AlertDialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {removing?.length === 1
                ? t('removeOneTitle', { name: nameOf(removing[0]!) || tMenu('unnamed') })
                : t('removeTitle', { count: removing?.length ?? 0 })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t('removeDescription', { count: removing?.length ?? 0 })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (removing) void remove(removing.map((p) => p.id));
                setRemoving(null);
              }}
            >
              {t('remove')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
