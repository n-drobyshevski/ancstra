'use client';

import { immediateRelatives } from '@/lib/tree/fan';
import { useEffect, useCallback, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Network, UserPlus, FileText, Target, Link2, Pencil, Check } from 'lucide-react';
import { RoleGate } from '@/components/auth/role-gate';
import { useTranslations } from 'next-intl';
import type { Event as PersonEvent, PersonListItem, TreeData } from '@ancstra/shared';
import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import {
  usePersonDetail,
  PersonHeader,
  DetailVitalInfoReadOnly,
  DetailFamily,
  DetailTimeline,
  DetailNotesReadOnly,
  DetailSources,
} from './detail-sections';
import { useInlineEdit, DetailVitalInfo, DetailNotes } from './detail-edit';
import { EventCreateDialog } from '@/components/event-create-dialog';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { PersonCreateDialog } from '@/components/person-create-dialog';
import { AddRelativeMenu, type AddMenuGroup } from '@/components/add-relative-menu';
import { PersonLinkDialog, type RelationType } from '@/components/person-link-dialog';
import { personDetailCache } from '@/lib/tree/person-detail-cache';
import { PersonPhotosSection } from '@/components/photos/person-photos';

const ADD_RELATION_KEYS: RelationType[] = ['spouse', 'father', 'mother', 'child', 'sibling'];

/* -------------------------------------------------------------------------- */
/*  Props                                                                      */
/* -------------------------------------------------------------------------- */

interface MobileDetailSheetProps {
  person: PersonListItem | null;
  treeData: TreeData;
  onClose: () => void;
  onFocusNode: (personId: string) => void;
  onSeeOnTree: (personId: string) => void;
  /** Optional controlled Vaul snap. When provided, the parent owns the snap
   *  state — used so siblings (TreeCanvas) can react to depth changes (e.g.
   *  reposition the React Flow Controls cluster). When omitted, the sheet
   *  manages snap internally. */
  snap?: number | string | null;
  setSnap?: (snap: number | string | null) => void;
  /** Set when the sheet is opened from the fan chart: the first action
   *  becomes "Centre fan" instead of "Tree". */
  onCentreFan?: (personId: string) => void;
}

/* -------------------------------------------------------------------------- */
/*  Inner content — rendered only when a person is selected                   */
/* -------------------------------------------------------------------------- */

function SheetContent({
  person,
  treeData,
  snap,
  onFocusNode,
  onSeeOnTree,
  onCentreFan,
  onExpand,
}: {
  person: PersonListItem;
  treeData: TreeData;
  snap: number | string | null;
  onFocusNode: (personId: string) => void;
  onSeeOnTree: (personId: string) => void;
  onCentreFan?: (personId: string) => void;
  /** Open the sheet fully (edit mode needs the scrolling body). */
  onExpand: () => void;
}) {
  const tRel = useTranslations('tree.mobile.relatives');
  const relatives = useMemo(() => immediateRelatives(treeData, person.id), [treeData, person.id]);
  const router = useRouter();
  const tMobile = useTranslations('tree.mobile');
  const tAdd = useTranslations('tree.mobile.addRelation');
  const tRelations = useTranslations('tree.mobile.addRelation.relations');
  const tActions = useTranslations('tree.detail.actionStrip');
  const { person: fullPerson, events, citationCount, isLoading, refresh } = usePersonDetail(person.id);
  // Same inline editing as the desktop panel: dates, places and notes become
  // tappable fields; family and timeline show their add / remove controls.
  const editState = useInlineEdit(person.id, refresh);
  // null = closed; { event: undefined } = create; { event: <ev> } = edit
  const [eventDialog, setEventDialog] = useState<{ event?: PersonEvent } | null>(null);
  const toggleEdit = () => {
    if (!editState.isEditMode) onExpand();
    editState.toggleEdit();
  };
  // 0.85 is the "fully open" snap where the body scrolls. 0.6 is the new
  // intermediate "reading" snap added in Phase 6; treat it like full so users
  // can scroll content without having to drag all the way up.
  const isFullSnap = snap === 0.85 || snap === 0.6;
  const [dialog, setDialog] = useState<{
    kind: 'create' | 'link';
    relation: RelationType;
  } | null>(null);

  const personSex = (fullPerson?.sex ?? person.sex) as 'M' | 'F' | 'U';
  const fullName = `${person.givenName} ${person.surname}`;
  // A recorded father or mother can't be added again, so those rows go.
  const addGroups: AddMenuGroup[] = ADD_RELATION_KEYS
    .filter((r) => !((r === 'father' || r === 'mother') && relatives.some((x) => x.kind === r)))
    .map((relation) => {
      const label = tRelations(relation);
      return {
        label,
        items: [
          { label: tAdd('linkAria', { relation: label }), shortLabel: tAdd('link'), icon: Link2, onSelect: () => setDialog({ kind: 'link', relation }) },
          { label: tAdd('newAria', { relation: label }), shortLabel: tAdd('new'), icon: UserPlus, onSelect: () => setDialog({ kind: 'create', relation }) },
        ],
      };
    });

  const handleAfterMutation = useCallback(() => {
    personDetailCache.invalidate(person.id);
    router.refresh();
    setDialog(null);
  }, [person.id, router]);

  // Remove buttons in DetailFamily / DetailTimeline (edit mode).
  const handleAfterRemoval = useCallback(() => {
    personDetailCache.invalidate(person.id);
    refresh();
    router.refresh();
  }, [person.id, refresh, router]);

  const handleAfterEvent = useCallback(() => {
    personDetailCache.invalidate(person.id);
    refresh();
    router.refresh();
    setEventDialog(null);
  }, [person.id, refresh, router]);

  return (
    <>
      {/* Accessibility title */}
      <DrawerTitle className="sr-only">
        {person.givenName} {person.surname}
      </DrawerTitle>

      {/* Peek header — always visible */}
      <div className={cn('shrink-0 border-b px-4 pb-3 pt-2', editState.isEditMode && 'bg-muted/40')}>
        <PersonHeader person={person} fullPerson={fullPerson} isLoading={isLoading} size="compact" />
        {relatives.length > 0 && (
          // One tap to a parent, partner or child without opening the full
          // sheet: the phone equivalent of following a line on the tree.
          <nav aria-label={tRel('label')} className="-mx-4 mt-3 overflow-x-auto px-4 [scrollbar-width:none]">
            <ul className="flex w-max gap-1.5">
              {relatives.map(({ person: r, kind }) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => onFocusNode(r.id)}
                    className="flex h-11 flex-col items-start justify-center rounded-md border px-2.5 text-left active:bg-muted"
                  >
                    <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{tRel(kind)}</span>
                    <span className="max-w-36 truncate text-sm leading-tight">{r.givenName || r.surname}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <div className="mt-3 flex items-center gap-2">
          {onCentreFan ? (
            <button
              type="button"
              onClick={() => onCentreFan(person.id)}
              aria-label={tRel('centreHereAria', { name: fullName })}
              className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-md border text-sm font-medium text-foreground active:bg-muted"
            >
              <Target className="size-4" aria-hidden />
              {tRel('centreHere')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onSeeOnTree(person.id)}
              aria-label={tMobile('treeButtonAriaLabel', { name: fullName })}
              className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-md border text-sm font-medium text-foreground active:bg-muted"
            >
              <Network className="size-4" aria-hidden />
              {tMobile('treeButton')}
            </button>
          )}
          <RoleGate permission="family:create">
            <AddRelativeMenu
              compact
              title={tAdd('sheetTitle')}
              description={tAdd('sheetHint')}
              groups={addGroups}
              trigger={
                <button
                  type="button"
                  aria-label={tAdd('ariaLabel')}
                  className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-md border text-sm font-medium text-foreground active:bg-muted"
                >
                  <UserPlus className="size-4" aria-hidden />
                  {tAdd('label')}
                </button>
              }
            />
          </RoleGate>
          <RoleGate permission="person:edit">
            <button
              type="button"
              onClick={toggleEdit}
              aria-pressed={editState.isEditMode}
              className={cn(
                'inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-md border text-sm font-medium',
                editState.isEditMode
                  ? 'border-primary bg-primary text-primary-foreground active:bg-primary/90'
                  : 'text-foreground active:bg-muted',
              )}
            >
              {editState.isEditMode ? <Check className="size-4" aria-hidden /> : <Pencil className="size-4" aria-hidden />}
              {editState.isEditMode ? tActions('done') : tActions('edit')}
            </button>
          </RoleGate>
          {/* Icon only, so four actions fit a phone row. */}
          <Link
            href={`/persons/${person.id}?view=record`}
            aria-label={tActions('fullPage')}
            title={tActions('fullPage')}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border text-foreground active:bg-muted"
          >
            <FileText className="size-4" aria-hidden />
          </Link>
        </div>
      </div>

      {/* Full content — scrollable, only accessible at 0.85 snap */}
      <div
        className={`flex-1 ${isFullSnap ? 'overflow-y-auto' : 'overflow-hidden'} pb-safe`}
      >
        {isLoading ? (
          <div className="p-4 space-y-3">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-56" />
            <Skeleton className="h-3 w-48" />
            <Skeleton className="h-3 w-36" />
          </div>
        ) : editState.isEditMode ? (
          <>
            <DetailVitalInfo fullPerson={fullPerson} isLoading={isLoading} editState={editState} />
            <PersonPhotosSection key={person.id} personId={person.id} personName={fullName} editMode />
            <DetailFamily
              person={person}
              treeData={treeData}
              onFocusNode={onFocusNode}
              editMode
              onAddRelation={(kind, relation) => setDialog({ kind, relation })}
              onMutated={handleAfterRemoval}
            />
            <DetailTimeline
              events={events}
              person={person}
              isLoading={isLoading}
              editMode
              onAddEvent={() => setEventDialog({})}
              onEditEvent={(ev) => setEventDialog({ event: ev })}
              onMutated={handleAfterRemoval}
            />
            <DetailNotes notes={fullPerson?.notes} isLoading={isLoading} editState={editState} />
          </>
        ) : (
          <>
            <DetailVitalInfoReadOnly fullPerson={fullPerson} isLoading={isLoading} />
            <PersonPhotosSection key={person.id} personId={person.id} personName={fullName} editMode={false} />
            <DetailFamily
              person={person}
              treeData={treeData}
              onFocusNode={onFocusNode}
            />
            <DetailTimeline events={events} person={person} isLoading={isLoading} />
            <DetailNotesReadOnly notes={fullPerson?.notes} isLoading={isLoading} />
            <DetailSources
              personId={person.id}
              citationCount={citationCount}
              isLoading={isLoading}
            />
          </>
        )}
      </div>

      {dialog?.kind === 'create' && (
        <PersonCreateDialog
          open
          onOpenChange={(open) => { if (!open) setDialog(null); }}
          personId={person.id}
          personName={fullName}
          personSex={personSex}
          relationType={dialog.relation}
          onCreated={handleAfterMutation}
          successAction={{ label: tActions('switchToPerson'), onClick: (newId) => onSeeOnTree(newId) }}
        />
      )}
      {dialog?.kind === 'link' && (
        <PersonLinkDialog
          open
          onOpenChange={(open) => { if (!open) setDialog(null); }}
          personId={person.id}
          personName={fullName}
          personSex={personSex}
          relationType={dialog.relation}
          onLinked={handleAfterMutation}
          successAction={{ label: tActions('switchToPerson'), onClick: (linkedId) => onSeeOnTree(linkedId) }}
        />
      )}
      {eventDialog && (
        <EventCreateDialog
          open
          onOpenChange={(open) => { if (!open) setEventDialog(null); }}
          personId={person.id}
          personName={fullName}
          event={eventDialog.event}
          onSaved={handleAfterEvent}
        />
      )}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*  MobileDetailSheet                                                          */
/* -------------------------------------------------------------------------- */

export function MobileDetailSheet({
  person,
  treeData,
  onClose,
  onFocusNode,
  onSeeOnTree,
  snap: snapProp,
  setSnap: setSnapProp,
  onCentreFan,
}: MobileDetailSheetProps) {
  // Internal snap state used only when the parent doesn't pass one in. The
  // Vaul controlled API needs both `activeSnapPoint` and `setActiveSnapPoint`
  // to be defined — controlled vs uncontrolled is decided once at mount.
  const [internalSnap, setInternalSnap] = useState<number | string | null>(0.35);
  const isControlled = snapProp !== undefined && setSnapProp !== undefined;
  const snap = isControlled ? snapProp! : internalSnap;
  const setSnap = isControlled ? setSnapProp! : setInternalSnap;

  // Reset to peek snap whenever the selected person changes. When parent
  // owns snap, parent should also own this reset — but we run the reset
  // here too so uncontrolled callers Just Work.
  useEffect(() => {
    if (person && !isControlled) {
      setInternalSnap(0.35);
    }
    // We intentionally depend on `person?.id` only — the controlled-mode
    // parent handles its own reset; we don't want to clobber an external
    // snap value just because this effect re-fired.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [person?.id, isControlled]);

  // Radix Dialog (used by Vaul) sets pointer-events:none on <body> when open.
  // For our non-modal drawer this blocks touch on the canvas underneath.
  // Counteract by observing and removing the style.
  useEffect(() => {
    if (!person) return;
    const restore = () => {
      if (document.body.style.pointerEvents === 'none') {
        document.body.style.removeProperty('pointer-events');
      }
    };
    restore();
    const obs = new MutationObserver(restore);
    obs.observe(document.body, { attributeFilter: ['style'] });
    return () => obs.disconnect();
  }, [person]);

  return (
    <Drawer
      open={!!person}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      // Three snaps so the user can park the sheet at peek (just header +
      // chips), reading (~60% — body content visible without losing the
      // canvas behind), or full (almost full-screen, body scrolls). Vaul's
      // fadeFromIndex needs to point at the last snap so the dim only ramps
      // in at the deepest depth.
      snapPoints={[0.35, 0.6, 0.85]}
      activeSnapPoint={snap}
      setActiveSnapPoint={setSnap}
      fadeFromIndex={2}
      modal={false}
      shouldScaleBackground={false}
    >
      {/* overlay={false}: skip opaque overlay so canvas stays visible and touchable */}
      <DrawerContent overlay={false} className="data-[vaul-drawer-direction=bottom]:h-dvh data-[vaul-drawer-direction=bottom]:max-h-dvh">
        {person && (
          <SheetContent
            person={person}
            treeData={treeData}
            snap={snap}
            onFocusNode={onFocusNode}
            onSeeOnTree={onSeeOnTree}
            onCentreFan={onCentreFan}
            onExpand={() => setSnap(0.85)}
          />
        )}
      </DrawerContent>
    </Drawer>
  );
}
