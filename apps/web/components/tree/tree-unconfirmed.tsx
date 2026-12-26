'use client';

import { isKnownLiving } from '@ancstra/shared/living';
import { useDeferredValue, useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Check, EllipsisVertical, FileText, Link2, Network, Search, Trash2, Undo2, UserX, X } from 'lucide-react';
import type { PersonListItem, RuledOutPerson, TreeData } from '@ancstra/shared';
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
import type { ProposedRelationshipForCanvas } from '@/lib/queries';
import { lifespanParts } from '@/lib/tree/lifespan';
import {
  groupRuledOut,
  groupUnconfirmed,
  nameMatcher,
  searchUnconfirmed,
  type KnownRelatives,
  type RuledOutGroup,
  type SuggestedFamily,
  type SuggestedLink,
  type UnconfirmedPerson,
  type UnlinkedFamily,
} from '@/lib/tree/unconfirmed';
import { cn } from '@/lib/utils';
import { RuleOutDialog, ruleOutSubject, type RuleOutSubject } from './rule-out-dialog';
import { UnconfirmedBadge } from './unconfirmed-badge';
import { useUnconfirmedActions } from './use-unconfirmed-actions';

const RELATIONS: RelationType[] = ['father', 'mother', 'spouse', 'child', 'sibling'];
const RELATIVE_KINDS: (keyof KnownRelatives)[] = ['parents', 'partners', 'siblings', 'children'];
/** Names listed per kind of relative before "+3". */
const NAMES_SHOWN = 2;
/** Reasons longer than this get a toggle; shorter ones fit the three clamped lines. */
const LONG_REASON = 200;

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

/** Why a link is suggested. Long reasons are cut to three lines until opened. */
function Reason({ text }: { text: string }) {
  const t = useTranslations('tree.unconfirmed.suggested');
  const [expanded, setExpanded] = useState(false);
  const long = text.length > LONG_REASON;
  return (
    <div className="max-w-prose text-[13px]">
      <p className={cn('wrap-break-word whitespace-pre-line', long && !expanded && 'line-clamp-3')}>{text}</p>
      {long && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="relative mt-0.5 rounded-sm font-medium text-primary underline-offset-2 outline-none after:absolute after:-inset-x-3 after:-inset-y-3 hover:underline focus-visible:ring-2 focus-visible:ring-ring md:after:hidden"
        >
          {t(expanded ? 'less' : 'more')}
        </button>
      )}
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
  /** Links proposed from research and not decided yet. */
  proposals: readonly ProposedRelationshipForCanvas[];
  /** People marked as not ours, who are not in `treeData`. */
  ruledOut: readonly RuledOutPerson[];
  selectedId: string | null;
  onSelect: (personId: string) => void;
  onSeeOnTree: (personId: string) => void;
}

/**
 * Everyone who isn't confirmed yet, by family, with what can be done about
 * them: accept a suggested link, link them to someone in the tree, confirm
 * them, or say that they are not ours. Those who are not ours come last.
 */
export function TreeUnconfirmed({ treeData, proposals, ruledOut, selectedId, onSelect, onSeeOnTree }: TreeUnconfirmedProps) {
  const t = useTranslations('tree.unconfirmed');
  const tMenu = useTranslations('tree.contextMenu');
  const canEdit = useHasPermission('person:edit');
  const canLink = useHasPermission('family:create');
  const canReject = useHasPermission('ai:research');
  const canRemove = useHasPermission('person:delete');
  const { busy, mark, remove, reload, bringBack, accept, reject } = useUnconfirmedActions();
  const [query, setQuery] = useState('');
  const search = useDeferredValue(query);
  const [linking, setLinking] = useState<{ person: PersonListItem; relation: RelationType } | null>(null);
  const [removing, setRemoving] = useState<PersonListItem[] | null>(null);
  const [rulingOut, setRulingOut] = useState<RuleOutSubject | null>(null);

  const all = useMemo(() => groupUnconfirmed(treeData, proposals), [treeData, proposals]);
  const groups = useMemo(() => searchUnconfirmed(all, search), [all, search]);
  const notOurs = useMemo(() => ruledOut.filter(nameMatcher(search)), [ruledOut, search]);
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

  const label = (p: PersonListItem) => nameOf(p) || tMenu('unnamed');
  const factsText = (p: PersonListItem) => [years(p), p.birthPlace].filter(Boolean).join(' · ');

  const moreMenu = (person: PersonListItem, waiting: boolean) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className={ICON_ACTION} disabled={waiting} aria-label={t('moreAria', { name: label(person) })}>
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
        {canEdit && (
          <DropdownMenuItem className="max-md:min-h-11" onSelect={() => setRulingOut(ruleOutSubject([person]))}>
            <UserX aria-hidden />
            {t('notOurs.action')}
          </DropdownMenuItem>
        )}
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
  );

  const suggestion = ({ id, person: { person }, relation, reason }: SuggestedLink) => {
    const name = label(person);
    const facts = factsText(person);
    const waiting = busy.has(id) || busy.has(person.id);
    return (
      <li
        key={id}
        className={cn(
          'flex flex-col gap-2 px-4 py-3 @2xl:flex-row @2xl:items-start @2xl:gap-4',
          selectedId === person.id && 'bg-accent',
        )}
      >
        <div className="min-w-0 flex-1 space-y-1">
          <button
            type="button"
            onClick={() => onSelect(person.id)}
            aria-current={selectedId === person.id || undefined}
            className="block w-full rounded-sm text-left outline-none max-md:min-h-11 focus-visible:ring-2 focus-visible:ring-ring [&:hover_span:first-child]:underline"
          >
            <span className="block truncate text-sm font-medium underline-offset-2">{name}</span>
            <span className="block text-[13px] text-muted-foreground tabular-nums">
              {[t(`suggested.relation.${relation}`, { sex: person.sex }), facts].filter(Boolean).join(' · ')}
            </span>
          </button>
          {reason && <Reason text={reason} />}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {canLink && (
            <Button
              variant="outline"
              className={ACTION}
              disabled={waiting}
              onClick={() => void accept(id, { id: person.id, name }, onSeeOnTree)}
              aria-label={t('suggested.acceptAria', { name })}
            >
              <Check className="size-3.5" aria-hidden />
              {t('suggested.accept')}
            </Button>
          )}
          {canReject && (
            <Button
              variant="outline"
              className={ACTION}
              disabled={waiting}
              onClick={() => void reject(id, person.id)}
              aria-label={t('suggested.rejectAria', { name })}
            >
              <X className="size-3.5" aria-hidden />
              {t('suggested.reject')}
            </Button>
          )}
          {moreMenu(person, waiting)}
        </div>
      </li>
    );
  };

  const suggestedFamily = ({ to, links }: SuggestedFamily) => {
    const span = years(to);
    return (
      <li key={to.id} className="overflow-hidden rounded-md border bg-card">
        <div className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2.5 max-md:py-0.5">
          <h3 className="min-w-0 truncate text-sm font-semibold">
            <button
              type="button"
              onClick={() => onSelect(to.id)}
              className="max-w-full truncate rounded-sm underline-offset-2 max-md:min-h-11 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              {label(to)}
            </button>
          </h3>
          {span && <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{span}</span>}
          {to.unconfirmed && <UnconfirmedBadge />}
        </div>
        <ul className="divide-y">{links.map(suggestion)}</ul>
      </li>
    );
  };

  const row = ({ person, relatives }: UnconfirmedPerson) => {
    const name = label(person);
    const facts = factsText(person);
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
          className="min-w-0 flex-1 rounded-sm text-left outline-none max-md:min-h-11 focus-visible:ring-2 focus-visible:ring-ring [&:hover_span:first-child]:underline"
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
          {canEdit && (
            // Phones have no room for a third button: it is in the menu there.
            <Button
              variant="outline"
              className={cn(ACTION, 'hidden @2xl:inline-flex')}
              disabled={waiting}
              onClick={() => setRulingOut(ruleOutSubject([person]))}
              aria-label={t('notOurs.actionAria', { name })}
            >
              <UserX className="size-3.5" aria-hidden />
              {t('notOurs.action')}
            </Button>
          )}
          {moreMenu(person, waiting)}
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
              {canEdit && (
                <Button
                  variant="outline"
                  className={ACTION}
                  disabled={waiting}
                  onClick={() => setRulingOut(ruleOutSubject(people))}
                  aria-label={t('notOurs.familyAria', { name: title, count: people.length })}
                >
                  <UserX className="size-3.5" aria-hidden />
                  {t('notOurs.action')}
                </Button>
              )}
              {canRemove && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" className={ICON_ACTION} disabled={waiting} aria-label={t('moreFamilyAria', { name: title })}>
                      <EllipsisVertical className="size-4" aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-44">
                    <DropdownMenuItem variant="destructive" className="max-md:min-h-11" onSelect={() => setRemoving(people)}>
                      <Trash2 aria-hidden />
                      {t('removeAll')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          )}
        </div>
        <ul className="divide-y">{f.members.map(row)}</ul>
      </li>
    );
  };

  const ruledOutGroup = ({ reason, people }: RuledOutGroup) => {
    const ids = people.map((p) => p.id);
    const several = people.length > 1;
    const back = (list: string[], text: string, aria: string) => canEdit && (
      <Button
        variant="outline"
        className={cn(ACTION, 'shrink-0')}
        disabled={list.some((id) => busy.has(id))}
        onClick={() => void bringBack(list)}
        aria-label={aria}
      >
        <Undo2 className="size-3.5" aria-hidden />
        {text}
      </Button>
    );
    return (
      <li key={ids[0]} className="overflow-hidden rounded-md border bg-card">
        {several && (
          <div className="flex items-center gap-3 border-b bg-muted/40 px-4 py-2.5">
            <p className="min-w-0 flex-1 text-[13px] wrap-break-word whitespace-pre-line">{reason ?? t('notOurs.noReason')}</p>
            {back(ids, t('notOurs.bringBackAll'), t('notOurs.bringBackAllAria', { count: ids.length }))}
          </div>
        )}
        <ul className="divide-y">
          {people.map((p) => {
            const facts = factsText(p);
            return (
              <li key={p.id} className="flex items-center gap-3 px-4 py-2">
                <div className="min-w-0 flex-1">
                  {/* They are not on the tree, so there is no panel to open. */}
                  <Link
                    href={`/persons/${p.id}`}
                    className="block truncate rounded-sm text-sm font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring max-md:py-1.5"
                  >
                    {label(p)}
                  </Link>
                  {facts && <p className="truncate text-[13px] text-muted-foreground tabular-nums">{facts}</p>}
                  {!several && <p className="text-[13px] wrap-break-word whitespace-pre-line">{reason ?? t('notOurs.noReason')}</p>}
                </div>
                {back([p.id], t('notOurs.bringBack'), t('notOurs.bringBackAria', { name: label(p) }))}
              </li>
            );
          })}
        </ul>
      </li>
    );
  };

  if (all.total === 0 && ruledOut.length === 0) {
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
            {all.total > 0 ? t('summary', { total: all.total, hidden }) : t('emptyTitle')}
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

        {groups.total === 0 && notOurs.length === 0 && (
          <p className="py-8 text-center text-sm text-muted-foreground" role="status">{t('noMatches', { query: search.trim() })}</p>
        )}
        {groups.suggested.length > 0 &&
          section(
            'unconfirmed-suggested',
            t('suggested.title'),
            groups.suggested.reduce((n, g) => n + g.links.length, 0),
            t('suggested.hint'),
            <ul className="space-y-4">{groups.suggested.map(suggestedFamily)}</ul>,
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
        {notOurs.length > 0 &&
          section(
            'unconfirmed-not-ours',
            t('notOurs.sectionTitle'),
            notOurs.length,
            t('notOurs.sectionHint'),
            <ul className="space-y-2">{groupRuledOut(notOurs).map(ruledOutGroup)}</ul>,
          )}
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

      <RuleOutDialog subject={rulingOut} onClose={() => setRulingOut(null)} />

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
