'use client';

import { useResearchPreview } from '@/hooks/use-experimental-features';
import { useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { Event as PersonEvent, PersonListItem, TreeData } from '@ancstra/shared';
import { Button } from '@/components/ui/button';
import { X, Pencil, FlaskConical, FileText, Network, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { RoleGate } from '@/components/auth/role-gate';
import { PersonCreateDialog } from '@/components/person-create-dialog';
import { PersonLinkDialog, type RelationType } from '@/components/person-link-dialog';
import { EventCreateDialog } from '@/components/event-create-dialog';
import {
  usePersonDetail,
  PersonHeader,
  DetailFamily,
  DetailTimeline,
  DetailSources,
} from './detail-sections';
import { useInlineEdit, DetailVitalInfo, DetailNotes } from './detail-edit';
import { personDetailCache } from '@/lib/tree/person-detail-cache';
import { PersonPhotosSection } from '@/components/photos/person-photos';

/* -------------------------------------------------------------------------- */
/*  Actions                                                                   */
/* -------------------------------------------------------------------------- */

function DetailActions({
  personId, isEditMode, onToggleEdit, onSeeOnTree,
}: {
  personId: string;
  isEditMode: boolean;
  onToggleEdit: () => void;
  onSeeOnTree: (personId: string) => void;
}) {
  const t = useTranslations('tree.detail.actionStrip');
  const researchOn = useResearchPreview();
  const itemClass = 'h-8 gap-1.5 px-2.5 text-xs';

  return (
    <div className="flex items-center gap-1 px-3 pb-3">
      <Button variant="ghost" size="sm" className={itemClass} onClick={() => onSeeOnTree(personId)}>
        <Network className="size-3.5" />
        {t('focus')}
      </Button>
      {researchOn && (
        <Button variant="ghost" size="sm" className={itemClass} asChild>
          <Link href={`/persons/${personId}?view=board`}>
            <FlaskConical className="size-3.5" />
            {t('research')}
          </Link>
        </Button>
      )}
      <Button variant="ghost" size="sm" className={itemClass} asChild>
        <Link href={`/persons/${personId}?view=record`}>
          <FileText className="size-3.5" />
          {t('fullPage')}
        </Link>
      </Button>
      <RoleGate permission="person:edit">
        <Button
          variant={isEditMode ? 'default' : 'outline'}
          size="sm"
          className={cn(itemClass, 'ml-auto')}
          onClick={onToggleEdit}
          aria-pressed={isEditMode}
        >
          {isEditMode ? <Check className="size-3.5" /> : <Pencil className="size-3.5" />}
          {isEditMode ? t('done') : t('edit')}
        </Button>
      </RoleGate>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Main Component                                                            */
/* -------------------------------------------------------------------------- */

interface TreeDetailPanelProps {
  person: PersonListItem;
  treeData: TreeData;
  onClose: () => void;
  onFocusNode: (personId: string) => void;
  onSeeOnTree: (personId: string) => void;
}

export function TreeDetailPanel({ person, treeData, onClose, onFocusNode, onSeeOnTree }: TreeDetailPanelProps) {
  const router = useRouter();
  const tHeader = useTranslations('tree.detail.header');
  const tActions = useTranslations('tree.detail.actionStrip');
  const { person: fullPerson, events, citationCount, isLoading, refresh } = usePersonDetail(person.id);
  const editState = useInlineEdit(person.id, refresh);
  const [dialog, setDialog] = useState<{
    kind: 'create' | 'link';
    relation: RelationType;
  } | null>(null);
  // null = closed; { event: undefined } = create; { event: <ev> } = edit
  const [eventDialog, setEventDialog] = useState<{ event?: PersonEvent } | null>(null);

  const handleAddRelation = useCallback((kind: 'create' | 'link', relation: RelationType) => {
    setDialog({ kind, relation });
  }, []);

  const fullName = `${person.givenName} ${person.surname}`;
  const personSex = (fullPerson?.sex ?? person.sex) as 'M' | 'F' | 'U';

  const handleAfterMutation = useCallback(() => {
    personDetailCache.invalidate(person.id);
    router.refresh();
    setDialog(null);
  }, [person.id, router]);

  // Triggered by inline remove buttons in DetailFamily / DetailTimeline.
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

  const switchTo = { label: tActions('switchToPerson'), onClick: (id: string) => onSeeOnTree(id) };

  return (
    <aside
      className="flex w-[400px] shrink-0 flex-col border-l border-border bg-card"
      aria-label={fullName}
      onKeyDown={(e) => {
        // Escape closes the panel unless a field or dialog handled it first.
        if (e.key === 'Escape' && !e.defaultPrevented && !editState.editingField) onClose();
      }}
    >
      {/* Header stays put while the body scrolls. */}
      <div className={cn('shrink-0 border-b', editState.isEditMode && 'bg-muted/40')}>
        <div className="px-4 pb-2 pt-4">
          <PersonHeader
            person={person}
            fullPerson={fullPerson}
            isLoading={isLoading}
            trailing={(
              <Button
                variant="ghost"
                size="icon"
                className="-mr-2 -mt-1 size-8 shrink-0"
                onClick={onClose}
                aria-label={tHeader('closeAriaLabel')}
              >
                <X className="size-4" />
              </Button>
            )}
          />
        </div>
        <DetailActions
          personId={person.id}
          isEditMode={editState.isEditMode}
          onToggleEdit={editState.toggleEdit}
          onSeeOnTree={onSeeOnTree}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <DetailVitalInfo fullPerson={fullPerson} isLoading={isLoading} editState={editState} />
        <PersonPhotosSection key={person.id} personId={person.id} personName={fullName} editMode={editState.isEditMode} />
        <DetailFamily
          person={person}
          treeData={treeData}
          onFocusNode={onFocusNode}
          editMode={editState.isEditMode}
          onAddRelation={handleAddRelation}
          onMutated={handleAfterRemoval}
        />
        <DetailTimeline
          events={events}
          person={person}
          isLoading={isLoading}
          editMode={editState.isEditMode}
          onAddEvent={() => setEventDialog({})}
          onEditEvent={(ev) => setEventDialog({ event: ev })}
          onMutated={handleAfterRemoval}
        />
        <DetailNotes notes={fullPerson?.notes} isLoading={isLoading} editState={editState} />
        <DetailSources personId={person.id} citationCount={citationCount} isLoading={isLoading} />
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
          successAction={switchTo}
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
          successAction={switchTo}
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
    </aside>
  );
}
