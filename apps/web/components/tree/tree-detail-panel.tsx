'use client';

import { useResearchPreview } from '@/hooks/use-experimental-features';
import { formatGenealogicalDate } from '@ancstra/shared/date-display';
import { useState, useCallback, useRef, useLayoutEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { Event as PersonEvent, Person, PersonListItem, TreeData } from '@ancstra/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { X, Pencil, FlaskConical, FileText, Network, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Linkified } from '@/lib/linkify';
import { RoleGate } from '@/components/auth/role-gate';
import { PersonCreateDialog } from '@/components/person-create-dialog';
import { PersonLinkDialog, type RelationType } from '@/components/person-link-dialog';
import { EventCreateDialog } from '@/components/event-create-dialog';
import {
  usePersonDetail,
  PersonHeader,
  SectionHeading,
  VitalRow,
  VitalSkeleton,
  DetailFamily,
  DetailTimeline,
  DetailSources,
} from './detail-sections';
import { personDetailCache } from '@/lib/tree/person-detail-cache';

/* -------------------------------------------------------------------------- */
/*  useInlineEdit                                                             */
/* -------------------------------------------------------------------------- */

type EditableFieldName = 'birthDate' | 'birthPlace' | 'deathDate' | 'deathPlace' | 'notes';

interface InlineEditState {
  /** The person the open field belongs to. Selecting another person closes the field. */
  forPerson: string;
  isEditMode: boolean;
  editingField: EditableFieldName | null;
  editValue: string;
  originalValue: string;
  isSaving: boolean;
}

function useInlineEdit(personId: string, onSaved: () => void) {
  const t = useTranslations('tree.detail.vital');
  const [state, setState] = useState<InlineEditState>({
    forPerson: personId, isEditMode: false, editingField: null, editValue: '', originalValue: '', isSaving: false,
  });

  // A different person was selected while a field was open: close it without
  // saving, so the text typed for one person can never land on another.
  // (Adjusting state during render is React's recommended pattern here.)
  if (state.forPerson !== personId) {
    setState((prev) => ({ ...prev, forPerson: personId, editingField: null, editValue: '', originalValue: '', isSaving: false }));
  }

  // Latest state for the blur handler, which can run from a stale closure
  // after Escape has already closed the field.
  const stateRef = useRef(state);
  useLayoutEffect(() => {
    stateRef.current = state;
  });

  const toggleEdit = useCallback(() => {
    setState((prev) => ({ ...prev, isEditMode: !prev.isEditMode, editingField: null, editValue: '', originalValue: '' }));
  }, []);

  const startEdit = useCallback((field: EditableFieldName, currentValue: string) => {
    setState((prev) => ({ ...prev, editingField: field, editValue: currentValue, originalValue: currentValue }));
  }, []);

  const cancelEdit = useCallback(() => {
    const next = { ...stateRef.current, editingField: null, editValue: '', originalValue: '' };
    stateRef.current = next;
    setState(next);
  }, []);

  const setEditValue = useCallback((value: string) => {
    setState((prev) => ({ ...prev, editValue: value }));
  }, []);

  const saveField = useCallback(async () => {
    const cur = stateRef.current;
    if (!cur.editingField || cur.isSaving || cur.forPerson !== personId) return;
    const field = cur.editingField;
    const value = cur.editValue.trim();
    if (value === cur.originalValue.trim()) {
      cancelEdit();
      return;
    }
    setState((prev) => ({ ...prev, isSaving: true }));
    try {
      const res = await fetch(`/api/persons/${personId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        // An empty string clears the field. Recording a death also means the
        // person is no longer presumed living — otherwise the Died row would
        // vanish again as soon as edit mode is closed.
        body: JSON.stringify({
          [field]: value,
          ...((field === 'deathDate' || field === 'deathPlace') && value !== '' ? { isLiving: false } : {}),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || t('saveFailed'));
        setState((prev) => ({ ...prev, isSaving: false }));
        return;
      }
      personDetailCache.invalidate(personId);
      onSaved();
      setState((prev) => (prev.forPerson === personId
        ? { ...prev, editingField: null, editValue: '', originalValue: '', isSaving: false }
        : prev));
    } catch {
      toast.error(t('saveFailed'));
      setState((prev) => ({ ...prev, isSaving: false }));
    }
  }, [personId, onSaved, cancelEdit, t]);

  return { ...state, toggleEdit, startEdit, cancelEdit, setEditValue, saveField };
}

type EditState = ReturnType<typeof useInlineEdit>;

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
/*  EditableField                                                             */
/* -------------------------------------------------------------------------- */

function EditableField({
  field, value, editState, label, placeholder,
}: {
  field: EditableFieldName;
  value: string;
  editState: EditState;
  label: string;
  placeholder?: string;
}) {
  const t = useTranslations('tree.detail.editableField');
  const isEditing = editState.editingField === field;

  if (isEditing) {
    return (
      <Input
        autoFocus
        className="h-8 text-sm"
        value={editState.editValue}
        onChange={(e) => editState.setEditValue(e.target.value)}
        onBlur={() => void editState.saveField()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); void editState.saveField(); }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editState.cancelEdit(); }
        }}
        disabled={editState.isSaving}
        placeholder={placeholder ?? label}
        aria-label={label}
      />
    );
  }

  if (!editState.isEditMode) {
    return value ? <>{value}</> : null;
  }

  // Edit mode: the value itself is the button. Dashed outline marks it as editable.
  return (
    <button
      type="button"
      onClick={() => editState.startEdit(field, value)}
      className={cn(
        '-mx-1.5 rounded px-1.5 py-0.5 text-left outline-1 outline-dashed outline-transparent hover:outline-border focus-visible:outline-ring',
        !value && 'font-normal text-muted-foreground',
      )}
      aria-label={value ? t('editAria', { label }) : t('addAria', { label })}
    >
      {value || t('addPrefix', { label: label.toLowerCase() })}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/*  DetailVitalInfo                                                           */
/* -------------------------------------------------------------------------- */

function DetailVitalInfo({
  fullPerson, isLoading, editState,
}: {
  fullPerson: Person | null;
  isLoading: boolean;
  editState: EditState;
}) {
  const t = useTranslations('tree.detail.vital');
  const tFields = useTranslations('tree.detail.vital.fields');
  const locale = useLocale();

  if (isLoading) return <VitalSkeleton />;
  if (!fullPerson) return null;

  const edit = editState.isEditMode;
  const showDeath = !fullPerson.isLiving || edit;
  const unknown = <span className="font-normal text-muted-foreground/70">{t('unknown')}</span>;

  const date = (field: 'birthDate' | 'deathDate', v: string | null | undefined) =>
    edit
      ? <EditableField field={field} value={v ?? ''} editState={editState} label={tFields(field)} placeholder={t('datePlaceholder')} />
      : (v ? formatGenealogicalDate(v, locale) : unknown);
  const place = (field: 'birthPlace' | 'deathPlace', v: string | null | undefined) =>
    edit
      ? <EditableField field={field} value={v ?? ''} editState={editState} label={tFields(field)} />
      : v;

  return (
    <section className="border-b px-4 py-4">
      <SectionHeading>{t('heading')}</SectionHeading>
      <dl>
        <VitalRow label={t('born')} value={date('birthDate', fullPerson.birthDate)} place={place('birthPlace', fullPerson.birthPlace)} />
        {showDeath && (
          <VitalRow label={t('died')} value={date('deathDate', fullPerson.deathDate)} place={place('deathPlace', fullPerson.deathPlace)} />
        )}
      </dl>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  DetailNotes                                                               */
/* -------------------------------------------------------------------------- */

function DetailNotes({
  notes, isLoading, editState,
}: {
  notes: string | null | undefined;
  isLoading: boolean;
  editState: EditState;
}) {
  const t = useTranslations('tree.detail.notes');
  const [showFull, setShowFull] = useState(false);
  const isEditing = editState.editingField === 'notes';
  const text = notes ?? '';

  if (isLoading) {
    return (
      <section className="border-b px-4 py-4">
        <Skeleton className="h-3 w-full" />
        <Skeleton className="mt-1 h-3 w-2/3" />
      </section>
    );
  }

  if (!text && !editState.isEditMode) return null;

  const isLong = text.length > 240 || text.split('\n').length > 4;

  return (
    <section className="border-b px-4 py-4">
      <SectionHeading>{t('heading')}</SectionHeading>
      {isEditing ? (
        <div className="space-y-1.5">
          <Textarea
            autoFocus
            className="min-h-[120px] text-sm"
            value={editState.editValue}
            onChange={(e) => editState.setEditValue(e.target.value)}
            onBlur={() => void editState.saveField()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editState.cancelEdit(); }
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void editState.saveField(); }
            }}
            disabled={editState.isSaving}
            placeholder={t('placeholder')}
            aria-label={t('heading')}
          />
          <p className="text-[11px] text-muted-foreground">{t('saveHint')}</p>
        </div>
      ) : editState.isEditMode ? (
        <button
          type="button"
          onClick={() => editState.startEdit('notes', text)}
          className={cn(
            '-mx-1.5 block w-[calc(100%+0.75rem)] whitespace-pre-wrap break-words rounded px-1.5 py-1 text-left text-sm outline-1 outline-dashed outline-transparent hover:outline-border focus-visible:outline-ring',
            text ? 'text-foreground/90' : 'text-muted-foreground',
          )}
        >
          {text || t('addPrompt')}
        </button>
      ) : (
        <>
          <div className={cn('whitespace-pre-wrap break-words text-sm text-foreground/90', !showFull && isLong && 'line-clamp-4')}>
            <Linkified text={text} />
          </div>
          {isLong && !showFull && (
            <button className="mt-1 text-xs text-primary hover:underline" onClick={() => setShowFull(true)}>
              {t('more')}
            </button>
          )}
        </>
      )}
    </section>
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
