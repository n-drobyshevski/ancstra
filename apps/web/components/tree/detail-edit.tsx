'use client';

/**
 * Inline editing for the person detail views (desktop panel and phone
 * sheet): an edit mode in which dates, places and notes become tappable
 * fields that save on blur / Enter and cancel on Escape, and sex is picked
 * from a segmented control that saves on tap.
 */

import { formatGenealogicalDate } from '@ancstra/shared/date-display';
import { useState, useCallback, useRef, useLayoutEffect } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import type { Person } from '@ancstra/shared';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { Linkified } from '@/lib/linkify';
import { SectionHeading, VitalRow, VitalSkeleton } from './detail-sections';
import { personDetailCache } from '@/lib/tree/person-detail-cache';
import { SexControl, type Sex } from '@/components/persons/sex-control';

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

export function useInlineEdit(personId: string, onSaved: () => void) {
  const t = useTranslations('tree.detail.vital');
  const router = useRouter();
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

  // Sex is picked from three options, so it saves on the tap itself.
  const saveSex = useCallback(async (sex: Sex) => {
    if (stateRef.current.isSaving) return;
    setState((prev) => ({ ...prev, isSaving: true }));
    try {
      const res = await fetch(`/api/persons/${personId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sex }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || t('saveFailed'));
        return;
      }
      personDetailCache.invalidate(personId);
      onSaved();
      // The card's colour stripe and the fan chart read sex from tree data.
      router.refresh();
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setState((prev) => ({ ...prev, isSaving: false }));
    }
  }, [personId, onSaved, router, t]);

  return { ...state, toggleEdit, startEdit, cancelEdit, setEditValue, saveField, saveSex };
}

export type EditState = ReturnType<typeof useInlineEdit>;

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
      <Input
        autoFocus
        className="h-10 text-base md:h-8 md:text-sm"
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
        {edit && (
          <div className="grid grid-cols-[4rem_1fr] items-center gap-x-3 py-1">
            <dt id={`sex-label-${fullPerson.id}`} className="text-xs text-muted-foreground">{tSex('sex')}</dt>
            <dd className="min-w-0">
              <SexControl
                labelledBy={`sex-label-${fullPerson.id}`}
                value={(fullPerson.sex ?? 'U') as Sex}
                onChange={(v) => { if (v !== fullPerson.sex) void editState.saveSex(v); }}
                disabled={editState.isSaving}
              />
            </dd>
          </div>
        )}
      </dl>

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
            className="min-h-[120px] text-base md:text-sm"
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

