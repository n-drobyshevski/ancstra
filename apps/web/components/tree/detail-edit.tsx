'use client';

/**
 * Inline editing for the person detail views (desktop panel and phone
 * sheet): an edit mode in which dates, places and notes become tappable
 * fields that save on blur / Enter and cancel on Escape, and sex is picked
 * from a segmented control that saves on tap.
 */

import { formatGenealogicalDate } from '@ancstra/shared/date-display';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import type { Person } from '@ancstra/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { Linkified } from '@/lib/linkify';
import { SectionHeading, VitalRow, VitalSkeleton } from './detail-sections';
import type { EditableFieldName } from '@/lib/live/protocol';
import { ownWriteHeaders } from '@/lib/live/tab';
import { useAnnounce, useVisitors } from './live-updates';
import { FieldVisitors } from './presence-marks';
import { personDetailCache } from '@/lib/tree/person-detail-cache';
import { personEditConflict, personFieldValues } from '@/lib/persons/edit-diff';
import { SexControl, type Sex } from '@/components/persons/sex-control';
import { UnconfirmedSwitch } from './unconfirmed-switch';
import { useUnconfirmedActions } from './use-unconfirmed-actions';

/* -------------------------------------------------------------------------- */
/*  useInlineEdit                                                             */
/* -------------------------------------------------------------------------- */

interface InlineEditState {
  /** The person the open field belongs to. Selecting another person closes the field. */
  forPerson: string;
  isEditMode: boolean;
  editingField: EditableFieldName | null;
  editValue: string;
  originalValue: string;
  isSaving: boolean;
  /** Someone else changed the open field: `originalValue` is their value, `editValue` what this user typed. */
  conflict: boolean;
}

export function useInlineEdit(personId: string, onSaved: () => void) {
  const t = useTranslations('tree.detail.vital');
  const tSex = useTranslations('persons.editor.sexValues');
  const router = useRouter();
  const [state, setState] = useState<InlineEditState>({
    forPerson: personId, isEditMode: false, editingField: null, editValue: '', originalValue: '', isSaving: false, conflict: false,
  });

  // A different person was selected while a field was open: close it without
  // saving, so the text typed for one person can never land on another.
  // (Adjusting state during render is React's recommended pattern here.)
  if (state.forPerson !== personId) {
    setState((prev) => ({ ...prev, forPerson: personId, editingField: null, editValue: '', originalValue: '', isSaving: false, conflict: false }));
  }

  // Latest state for the blur handler, which can run from a stale closure
  // after Escape has already closed the field.
  const stateRef = useRef(state);
  useLayoutEffect(() => {
    stateRef.current = state;
  });

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useAnnounce('field', state.editingField);

  const toggleEdit = useCallback(() => {
    setState((prev) => ({ ...prev, isEditMode: !prev.isEditMode, editingField: null, editValue: '', originalValue: '', conflict: false }));
  }, []);

  const startEdit = useCallback((field: EditableFieldName, currentValue: string) => {
    setState((prev) => ({ ...prev, editingField: field, editValue: currentValue, originalValue: currentValue, conflict: false }));
  }, []);

  const cancelEdit = useCallback(() => {
    const next = { ...stateRef.current, editingField: null, editValue: '', originalValue: '', conflict: false };
    stateRef.current = next;
    setState(next);
  }, []);

  const setEditValue = useCallback((value: string) => {
    setState((prev) => ({ ...prev, editValue: value }));
  }, []);

  // Leaving the field saves it too, except while the message about someone
  // else's change is open: then only a choice, or Enter, does.
  const saveField = useCallback(async (trigger: 'submit' | 'blur' = 'submit') => {
    const cur = stateRef.current;
    if (!cur.editingField || cur.isSaving || cur.forPerson !== personId) return;
    if (cur.conflict && trigger === 'blur') return;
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
        headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
        // An empty string clears the field.
        body: JSON.stringify({
          [field]: value,
          base: { [field]: cur.originalValue },
        }),
      });
      const data = await res.json().catch(() => ({}));
      const conflict = personEditConflict(res.status, data);
      if (conflict) {
        const theirs = personFieldValues(conflict.current)[field];
        personDetailCache.put(personId, conflict.current);
        if (mountedRef.current && stateRef.current.forPerson === personId) {
          // Reopen the field if "Done" or a tap elsewhere closed it, so what
          // was typed isn't lost.
          setState((prev) => ({
            ...prev, isEditMode: true, editingField: field, editValue: cur.editValue, originalValue: theirs, isSaving: false, conflict: true,
          }));
        } else {
          toast.error(`${t('conflict.notSaved', { kind: kindOf(value), mine: shorten(value) })} ${t('conflict.changed', { kind: kindOf(theirs), value: shorten(theirs) })}`);
        }
        return;
      }
      if (!res.ok) {
        toast.error(data.error || t('saveFailed'));
        setState((prev) => ({ ...prev, isSaving: false }));
        return;
      }
      // Show the saved value at once: an edit started from the old one would
      // look like someone else's change to the server.
      if (data.id === personId) personDetailCache.put(personId, data);
      onSaved();
      setState((prev) => {
        if (prev.forPerson !== personId) return prev;
        // Another field may have been opened while this one was saving.
        return prev.editingField === field
          ? { ...prev, editingField: null, editValue: '', originalValue: '', isSaving: false, conflict: false }
          : { ...prev, isSaving: false };
      });
    } catch {
      toast.error(t('saveFailed'));
      setState((prev) => ({ ...prev, isSaving: false }));
    }
  }, [personId, onSaved, cancelEdit, t]);

  // Sex is picked from three options, so it saves on the tap itself.
  const saveSex = useCallback(async (sex: Sex, current: Sex) => {
    if (stateRef.current.isSaving) return;
    setState((prev) => ({ ...prev, isSaving: true }));
    try {
      const res = await fetch(`/api/persons/${personId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
        body: JSON.stringify({ sex, base: { sex: current } }),
      });
      const data = await res.json().catch(() => ({}));
      const conflict = personEditConflict(res.status, data);
      if (conflict) {
        // The control now shows the other value; another tap changes it.
        personDetailCache.put(personId, conflict.current);
        toast.error(t('conflict.changed', { kind: 'other', value: tSex(conflict.current.sex) }));
      } else if (!res.ok) {
        toast.error(data.error || t('saveFailed'));
        return;
      } else if (data.id === personId) {
        personDetailCache.put(personId, data);
      }
      onSaved();
      // The card's colour stripe and the fan chart read sex from tree data.
      router.refresh();
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setState((prev) => ({ ...prev, isSaving: false }));
    }
  }, [personId, onSaved, router, t, tSex]);

  return { ...state, toggleEdit, startEdit, cancelEdit, setEditValue, saveField, saveSex };
}

export type EditState = ReturnType<typeof useInlineEdit>;

/* -------------------------------------------------------------------------- */
/*  EditConflict                                                              */
/* -------------------------------------------------------------------------- */

const kindOf = (value: string) => (value ? 'other' : 'cleared');
const shorten = (value: string) => (value.length > 80 ? `${value.slice(0, 80).trimEnd()}…` : value);

/** Under a field that someone else changed while it was open: which value to keep. */
function EditConflict({ editState }: { editState: EditState }) {
  const t = useTranslations('tree.detail.vital.conflict');
  if (!editState.conflict) return null;
  const theirs = editState.originalValue;
  // Pressing a button must not move focus out of the field first.
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();
  return (
    <div role="alert" className="mt-1.5 space-y-1.5 rounded-md bg-status-warning-bg px-2.5 py-2 text-xs font-normal text-status-warning-text">
      <p className="whitespace-pre-wrap break-words">{t('changed', { kind: kindOf(theirs), value: theirs })}</p>
      <div className="flex gap-2">
        <Button size="sm" className="h-10 flex-1 text-xs md:h-7 md:flex-none" onMouseDown={keepFocus} onClick={() => void editState.saveField()} disabled={editState.isSaving}>
          {t('keepMine')}
        </Button>
        <Button size="sm" variant="outline" className="h-10 flex-1 text-xs md:h-7 md:flex-none" onMouseDown={keepFocus} onClick={editState.cancelEdit} disabled={editState.isSaving}>
          {t('useTheirs')}
        </Button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  EditableField                                                             */
/* -------------------------------------------------------------------------- */

export function EditableField({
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
      <>
        <Input
          autoFocus
          className="h-10 text-base md:h-8 md:text-sm"
          value={editState.editValue}
          onChange={(e) => editState.setEditValue(e.target.value)}
          onBlur={() => void editState.saveField('blur')}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); void editState.saveField(); }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editState.cancelEdit(); }
          }}
          disabled={editState.isSaving}
          placeholder={placeholder ?? label}
          aria-label={label}
        />
        <EditConflict editState={editState} />
      </>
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

export function DetailVitalInfo({
  fullPerson, isLoading, editState,
}: {
  fullPerson: Person | null;
  isLoading: boolean;
  editState: EditState;
}) {
  const t = useTranslations('tree.detail.vital');
  const tFields = useTranslations('tree.detail.vital.fields');
  const tSex = useTranslations('persons.editor');
  const locale = useLocale();
  const visitors = useVisitors(editState.forPerson);
  const { mark, busy } = useUnconfirmedActions();

  if (isLoading) return <VitalSkeleton />;
  if (!fullPerson) return null;

  const edit = editState.isEditMode;
  const showDeath = !fullPerson.isLiving || edit;
  const unknown = <span className="font-normal text-muted-foreground/70">{t('unknown')}</span>;

  // An empty place has no line of its own unless someone is filling it in.
  const withVisitors = (field: EditableFieldName, content: ReactNode) =>
    visitors.some((v) => v.fields.includes(field))
      ? <>{content}<FieldVisitors personId={fullPerson.id} field={field} /></>
      : content;
  const date = (field: 'birthDate' | 'deathDate', v: string | null | undefined) => withVisitors(
    field,
    edit
      ? <EditableField field={field} value={v ?? ''} editState={editState} label={tFields(field)} placeholder={t('datePlaceholder')} />
      : (v ? formatGenealogicalDate(v, locale) : unknown),
  );
  const place = (field: 'birthPlace' | 'deathPlace', v: string | null | undefined) => withVisitors(
    field,
    edit
      ? <EditableField field={field} value={v ?? ''} editState={editState} label={tFields(field)} />
      : v,
  );

  return (
    <section className="border-b px-4 py-4">
      <SectionHeading>{t('heading')}</SectionHeading>
      <dl>
        <VitalRow label={t('born')} value={date('birthDate', fullPerson.birthDate)} place={place('birthPlace', fullPerson.birthPlace)} />
        {showDeath && (
          <VitalRow label={t('died')} value={date('deathDate', fullPerson.deathDate)} place={place('deathPlace', fullPerson.deathPlace)} />
        )}
        {edit && (
          <div className="grid grid-cols-[4rem_1fr] items-center gap-x-3 py-1">
            <dt id={`sex-label-${fullPerson.id}`} className="text-xs text-muted-foreground">{tSex('sex')}</dt>
            <dd className="min-w-0">
              <SexControl
                labelledBy={`sex-label-${fullPerson.id}`}
                value={(fullPerson.sex ?? 'U') as Sex}
                onChange={(v) => { if (v !== fullPerson.sex) void editState.saveSex(v, (fullPerson.sex ?? 'U') as Sex); }}
                disabled={editState.isSaving}
              />
            </dd>
          </div>
        )}
      </dl>
      {edit && !fullPerson.ruledOut && (
        <UnconfirmedSwitch
          className="mt-3"
          checked={Boolean(fullPerson.unconfirmed)}
          onCheckedChange={(on) => void mark([fullPerson.id], on)}
          disabled={editState.isSaving || busy.has(fullPerson.id)}
        />
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  DetailNotes                                                               */
/* -------------------------------------------------------------------------- */

export function DetailNotes({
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
  const beingEdited = useVisitors(editState.forPerson).some((v) => v.fields.includes('notes'));

  if (isLoading) {
    return (
      <section className="border-b px-4 py-4">
        <Skeleton className="h-3 w-full" />
        <Skeleton className="mt-1 h-3 w-2/3" />
      </section>
    );
  }

  if (!text && !editState.isEditMode && !beingEdited) return null;

  const isLong = text.length > 240 || text.split('\n').length > 4;

  return (
    <section className="border-b px-4 py-4">
      <SectionHeading>{t('heading')}</SectionHeading>
      {isEditing ? (
        <div className="space-y-1.5">
          <Textarea
            autoFocus
            className="min-h-[120px] text-base md:text-sm"
            value={editState.editValue}
            onChange={(e) => editState.setEditValue(e.target.value)}
            onBlur={() => void editState.saveField('blur')}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editState.cancelEdit(); }
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void editState.saveField(); }
            }}
            disabled={editState.isSaving}
            placeholder={t('placeholder')}
            aria-label={t('heading')}
          />
          <EditConflict editState={editState} />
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
      <FieldVisitors personId={editState.forPerson} field="notes" />
    </section>
  );
}

