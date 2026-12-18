'use client';

import { useEffect, useMemo, useRef, useState, Suspense, type KeyboardEvent } from 'react';
import { useFormStatus } from 'react-dom';
import { unstable_rethrow, useRouter, useSearchParams } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { parseDateInput } from '@ancstra/shared/date-input';
import type { PersonDetail } from '@ancstra/shared';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { PlaceInput, formatPlaceValue, parsePlaceValue, type PlaceValue } from '@/components/place-input';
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
import { usePersonDraft } from '@/components/persons/use-person-draft';
import { RoleGate } from '@/components/auth/role-gate';
import { DateInputField, dateFieldState, dateFieldValue } from '@/components/persons/date-input-field';
import { PossibleDuplicates } from '@/components/persons/possible-duplicates';
import { createRelatedPerson } from '@/server/api/routers/person/_actions';
import { personDetailCache } from '@/lib/tree/person-detail-cache';
import { cn } from '@/lib/utils';

type Sex = 'M' | 'F' | 'U';
const SEXES: readonly Sex[] = ['M', 'F', 'U'];
const RELATIONS = ['father', 'mother', 'spouse', 'child', 'sibling'] as const;
type Relation = (typeof RELATIONS)[number];

/** Same rule as the living-person filter: born more than 100 years ago means presumed dead. */
const PRESUMED_DEAD_AFTER_YEARS = 100;

interface PersonFormProps {
  person?: PersonDetail;
}

/** What a draft keeps. Plain data so it round-trips through JSON. */
interface DraftData {
  givenName: string;
  surname: string;
  sex: Sex;
  sexTouched: boolean;
  birthDate: string;
  birthPlace: PlaceValue;
  livingOverride: boolean | null;
  deathDate: string;
  deathPlace: PlaceValue;
  notes: string;
}

const EMPTY_PLACE: PlaceValue = { city: '', country: '' };

/**
 * Enter on a phone's "Next" key would submit the form (enterkeyhint only
 * changes the label). Move to the next field instead; Ctrl/Cmd+Enter saves.
 */
function onFormKeyDown(e: KeyboardEvent<HTMLFormElement>) {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
  const form = e.currentTarget;
  if (e.metaKey || e.ctrlKey) {
    e.preventDefault();
    form.requestSubmit();
    return;
  }
  const el = e.target;
  if (!(el instanceof HTMLInputElement) || el.type === 'hidden') return;
  // Search boxes inside the country picker portal bubble here through React.
  if (!form.contains(el) || el.closest('[cmdk-root]')) return;
  e.preventDefault();
  const fields = Array.from(
    form.querySelectorAll<HTMLElement>('input:not([type=hidden]):not(:disabled), textarea:not(:disabled)'),
  );
  fields[fields.indexOf(el) + 1]?.focus();
}

function defaultSex(relation: Relation | null, ofSex: string | null): Sex {
  if (relation === 'father') return 'M';
  if (relation === 'mother') return 'F';
  if (relation === 'spouse') return ofSex === 'M' ? 'F' : ofSex === 'F' ? 'M' : 'U';
  return 'U';
}

function SexControl({ value, onChange }: { value: Sex; onChange: (v: Sex) => void }) {
  const t = useTranslations('persons.editor');
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  // Radio-group keyboard model: arrows move and select, Tab leaves the group.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (SEXES.indexOf(value) + step + SEXES.length) % SEXES.length;
    onChange(SEXES[next]);
    refs.current[next]?.focus();
  }

  return (
    <div className="space-y-1.5">
      <Label id="sex-label">{t('sex')}</Label>
      <input type="hidden" name="sex" value={value} />
      <div
        role="radiogroup"
        aria-labelledby="sex-label"
        onKeyDown={onKeyDown}
        className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1 md:inline-grid md:w-auto"
      >
        {SEXES.map((s, i) => {
          const active = value === s;
          return (
            <button
              key={s}
              ref={(el) => { refs.current[i] = el; }}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onChange(s)}
              className={cn(
                'h-10 rounded-md px-4 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:h-7',
                active
                  ? 'bg-background text-foreground shadow-sm ring-1 ring-foreground/10'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t(`sexValues.${s}`)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SectionTitle({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="text-base font-semibold text-foreground">
      {children}
    </h2>
  );
}

/** Lives inside the <form> so useFormStatus sees server-action submissions. */
function SubmitButton({ busy, label, className }: { busy: boolean; label: string; className?: string }) {
  const t = useTranslations('persons.editor');
  const { pending } = useFormStatus();
  const saving = busy || pending;
  return (
    <Button type="submit" disabled={saving} aria-disabled={saving} className={className}>
      {saving ? t('saving') : label}
    </Button>
  );
}

function PersonFormInner({ person }: PersonFormProps) {
  const t = useTranslations('persons.editor');
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawRelation = searchParams.get('relation');
  const relation = (RELATIONS as readonly string[]).includes(rawRelation ?? '') ? (rawRelation as Relation) : null;
  const ofPersonId = searchParams.get('of');
  const isRelationContext = !!(relation && ofPersonId);
  const isEditMode = !!person;

  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [givenName, setGivenName] = useState(person?.givenName ?? '');
  const [surname, setSurname] = useState(person?.surname ?? '');
  const [sex, setSex] = useState<Sex>((person?.sex as Sex) ?? defaultSex(relation, null));
  const [sexTouched, setSexTouched] = useState(isEditMode);
  const [birthDate, setBirthDate] = useState(person?.birthDate ?? '');
  const [deathDate, setDeathDate] = useState(person?.deathDate ?? '');
  const [birthPlace, setBirthPlace] = useState<PlaceValue>(() => parsePlaceValue(person?.birthPlace));
  const [deathPlace, setDeathPlace] = useState<PlaceValue>(() => parsePlaceValue(person?.deathPlace));
  const [notes, setNotes] = useState(person?.notes ?? '');
  const [confirmLeave, setConfirmLeave] = useState(false);
  const format = useFormatter();

  // Living is inferred from the birth date until the person flips the switch.
  const [livingOverride, setLivingOverride] = useState<boolean | null>(isEditMode ? person.isLiving : null);
  const birth = parseDateInput(birthDate);
  const bornLongAgo =
    !!birth && Math.floor(birth.sort / 10000) < new Date().getFullYear() - PRESUMED_DEAD_AFTER_YEARS;
  const isLiving = livingOverride ?? !bornLongAgo;
  const livingInferred = livingOverride === null && bornLongAgo;

  const death = parseDateInput(deathDate);
  const deathBeforeBirth = !!birth && !!death && death.sort < birth.sort;

  // Name of the person the new one is linked to, for the header.
  const [target, setTarget] = useState<{ name: string; sex: string | null } | null>(null);
  useEffect(() => {
    if (!ofPersonId) return;
    const controller = new AbortController();
    fetch(`/api/persons/${ofPersonId}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setTarget({ name: `${data.givenName} ${data.surname}`.trim(), sex: data.sex ?? null });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [ofPersonId]);

  // A spouse defaults to the opposite sex of the partner, once we know it.
  const shownSex = !sexTouched && relation === 'spouse' && target ? defaultSex('spouse', target.sex) : sex;

  function pickSex(next: Sex) {
    setSexTouched(true);
    setSex(next);
  }

  const draftData = useMemo<DraftData>(
    () => ({ givenName, surname, sex, sexTouched, birthDate, birthPlace, livingOverride, deathDate, deathPlace, notes }),
    [givenName, surname, sex, sexTouched, birthDate, birthPlace, livingOverride, deathDate, deathPlace, notes],
  );
  const isDirty = !!(
    givenName.trim() || surname.trim() || birthDate.trim() || deathDate.trim() || notes.trim() ||
    formatPlaceValue(birthPlace) || formatPlaceValue(deathPlace)
  );

  const draft = usePersonDraft<DraftData>({
    enabled: !isEditMode,
    relation,
    ofPersonId,
    data: draftData,
    isDirty,
    onRestore: (d) => {
      setGivenName(d.givenName);
      setSurname(d.surname);
      setSex(d.sex);
      setSexTouched(d.sexTouched);
      setBirthDate(d.birthDate);
      setBirthPlace(d.birthPlace ?? EMPTY_PLACE);
      setLivingOverride(d.livingOverride);
      setDeathDate(d.deathDate);
      setDeathPlace(d.deathPlace ?? EMPTY_PLACE);
      setNotes(d.notes);
    },
  });

  function leave() {
    draft.clear();
    router.back();
  }

  function requestLeave() {
    if (isDirty && !isEditMode) setConfirmLeave(true);
    else router.back();
  }

  function discardDraft() {
    draft.clear();
    setGivenName('');
    setSurname('');
    setSex(defaultSex(relation, null));
    setSexTouched(false);
    setBirthDate('');
    setBirthPlace(EMPTY_PLACE);
    setLivingOverride(null);
    setDeathDate('');
    setDeathPlace(EMPTY_PLACE);
    setNotes('');
    draft.resume(false);
    document.getElementById('givenName')?.focus();
  }

  /** Blocks submission on dates that cannot be right. Returns false to stop. */
  function checkDates(): boolean {
    const bad = dateFieldState(birthDate) === 'future' ? 'birthDate' : !isLiving && dateFieldState(deathDate) === 'future' ? 'deathDate' : null;
    if (!bad) return true;
    document.getElementById(bad)?.focus();
    return false;
  }

  function collect() {
    // Edit uses PUT semantics: '' clears a stored value, undefined keeps it.
    const opt = (v: string) => {
      const s = v.trim();
      return isEditMode ? s : s || undefined;
    };
    return {
      givenName: givenName.trim(),
      surname: surname.trim(),
      sex: shownSex,
      birthDate: opt(dateFieldValue(birthDate)),
      birthPlace: opt(formatPlaceValue(birthPlace)),
      deathDate: opt(isLiving ? '' : dateFieldValue(deathDate)),
      deathPlace: opt(isLiving ? '' : formatPlaceValue(deathPlace)),
      isLiving,
      notes: opt(notes),
    };
  }

  function applyIssues(data: { issues?: { path?: string[]; message: string }[]; error?: string }, fallback: string) {
    if (data.issues?.length) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of data.issues) {
        const path = issue.path?.[0];
        if (path) fieldErrors[path] = issue.message;
      }
      setErrors(fieldErrors);
    } else {
      toast.error(data.error || fallback);
    }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    if (!checkDates()) {
      e.preventDefault();
      return;
    }
    // The relation path posts to a server action via the form's `action`.
    if (isRelationContext) return;
    e.preventDefault();
    setErrors({});
    setLoading(true);

    const body = collect();
    draft.clear();
    const res = await fetch(isEditMode ? `/api/persons/${person.id}` : '/api/persons', {
      method: isEditMode ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      applyIssues(await res.json().catch(() => ({})), t(isEditMode ? 'updateFailed' : 'createFailed'));
      if (!isEditMode) draft.resume();
      setLoading(false);
      return;
    }

    if (isEditMode) {
      personDetailCache.invalidate(person.id);
      toast.success(t('updated'));
      router.push(`/persons/${person.id}`);
      return;
    }
    const created = await res.json();
    toast.success(t('created', { name: `${body.givenName} ${body.surname}` }));
    router.push(`/persons/${created.id}`);
  }

  // tRPC's formAction types its input as the Zod shape, which does not match
  // React 19's `(formData: FormData) => Promise<void>`; normalizeFormData
  // converts the FormData before parsing, so the cast is safe at runtime.
  // On success the action redirects (a thrown Next.js signal we must let
  // through); anything else used to fail silently, so say so.
  const createRelated = createRelatedPerson as unknown as (formData: FormData) => Promise<void>;
  async function relatedAction(formData: FormData) {
    draft.clear();
    try {
      await createRelated(formData);
    } catch (err) {
      unstable_rethrow(err);
      draft.resume();
      toast.error(t('createFailed'));
    }
  }
  const actionProps = isRelationContext ? { action: relatedAction } : {};

  const title = isEditMode
    ? t('titleEdit', { name: `${person.givenName} ${person.surname}` })
    : relation && isRelationContext
      ? t(`titleRelation.${relation}`)
      : t('titleNew');
  const subtitle = isEditMode ? null : isRelationContext ? (target ? t('subtitleRelation', { name: target.name }) : null) : t('subtitleNew');
  const submitLabel = isEditMode ? t('saveEdit') : t('save');
  const submitPermission = isEditMode ? 'person:edit' : 'person:create';

  return (
    <>
      <header className="mb-5 flex items-start gap-2 md:mb-6">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={requestLeave}
          aria-label={t('back')}
          className="-ml-2 shrink-0 md:hidden"
        >
          <ArrowLeft />
        </Button>
        <div className="min-w-0 pt-1.5 md:pt-0">
          <h1 className="text-lg font-semibold leading-tight md:text-xl">{title}</h1>
          {subtitle && (
            // The generic hint costs two lines on a phone; the relation
            // subtitle (who this person is linked to) always shows.
            <p className={cn('mt-1 text-sm text-muted-foreground', !isRelationContext && 'max-md:hidden')}>
              {subtitle}
            </p>
          )}
        </div>
      </header>

      <Card className="max-md:gap-0 max-md:overflow-visible max-md:rounded-none max-md:bg-transparent max-md:py-0 max-md:ring-0">
        <CardContent className="max-md:px-0 md:px-6 md:py-2">
          {draft.restored && (
            <div
              role="status"
              className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg bg-muted py-2 pr-1.5 pl-3 text-sm"
            >
              <span className="py-1">{t('draftRestored', { time: format.relativeTime(draft.restored.savedAt, draft.restored.now) })}</span>
              <span className="-ml-2.5 flex gap-1 md:ml-0">
                <Button type="button" variant="ghost" size="sm" onClick={discardDraft} className="max-md:h-9">
                  {t('draftDiscard')}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={draft.dismissNotice} className="max-md:h-9">
                  {t('draftKeep')}
                </Button>
              </span>
            </div>
          )}
          {/* scroll-margin keeps a focused field clear of the sticky app
              header and of the pinned phone action bar. */}
          <form
            id="person-form"
            {...actionProps}
            onSubmit={handleSubmit}
            onKeyDown={onFormKeyDown}
            className="space-y-7 [&_input]:scroll-mt-20 [&_textarea]:scroll-mt-20 max-md:[&_input]:scroll-mb-28 max-md:[&_textarea]:scroll-mb-28"
          >
            {isRelationContext && (
              <>
                <input type="hidden" name="relation" value={relation ?? ''} />
                <input type="hidden" name="ofPersonId" value={ofPersonId ?? ''} />
                <input type="hidden" name="isLiving" value={String(isLiving)} />
              </>
            )}

            <section aria-labelledby="sec-name" className="space-y-4">
              <SectionTitle id="sec-name">{t('sections.name')}</SectionTitle>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="givenName">
                    {t('givenName')}
                    <span aria-hidden className="text-destructive">*</span>
                    <span className="sr-only">({t('required')})</span>
                  </Label>
                  <Input
                    id="givenName"
                    name="givenName"
                    required
                    value={givenName}
                    onChange={(e) => setGivenName(e.target.value)}
                    autoComplete="off"
                    autoCapitalize="words"
                    spellCheck={false}
                    enterKeyHint="next"
                    autoFocus={!isEditMode}
                    aria-invalid={!!errors.givenName || undefined}
                    aria-describedby={errors.givenName ? 'givenName-error' : undefined}
                  />
                  {errors.givenName && (
                    <p id="givenName-error" className="text-xs text-destructive">{errors.givenName}</p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="surname">
                    {t('surname')}
                    <span aria-hidden className="text-destructive">*</span>
                    <span className="sr-only">({t('required')})</span>
                  </Label>
                  <Input
                    id="surname"
                    name="surname"
                    required
                    value={surname}
                    onChange={(e) => setSurname(e.target.value)}
                    autoComplete="off"
                    autoCapitalize="words"
                    spellCheck={false}
                    enterKeyHint="next"
                    aria-invalid={!!errors.surname || undefined}
                    aria-describedby={errors.surname ? 'surname-error' : 'surname-hint'}
                  />
                  {errors.surname ? (
                    <p id="surname-error" className="text-xs text-destructive">{errors.surname}</p>
                  ) : (
                    <p id="surname-hint" className="text-xs text-muted-foreground">{t('surnameHint')}</p>
                  )}
                </div>
              </div>

              <PossibleDuplicates givenName={givenName} surname={surname} excludeId={person?.id} />

              <SexControl value={shownSex} onChange={pickSex} />
            </section>

            <section aria-labelledby="sec-birth" className="space-y-4 border-t pt-6">
              <SectionTitle id="sec-birth">{t('sections.birth')}</SectionTitle>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <DateInputField
                  id="birthDate"
                  name="birthDate"
                  label={t('date')}
                  value={birthDate}
                  onChange={setBirthDate}
                />
                <PlaceInput
                  id="birthPlace"
                  name="birthPlace"
                  label={t('place')}
                  value={birthPlace}
                  onChange={setBirthPlace}
                />
              </div>
            </section>

            <div className="flex items-start justify-between gap-4 border-t pt-6">
              <div className="space-y-1">
                <Label htmlFor="isLiving" className="text-base font-semibold">
                  {t('living')}
                </Label>
                <p id="isLiving-hint" className="text-xs text-muted-foreground">
                  {livingInferred ? t('livingAuto') : t('livingHint')}
                </p>
              </div>
              <Switch
                id="isLiving"
                checked={isLiving}
                onCheckedChange={setLivingOverride}
                aria-describedby="isLiving-hint"
                className="mt-0.5"
              />
            </div>

            {!isLiving && (
              <section aria-labelledby="sec-death" className="space-y-4">
                <SectionTitle id="sec-death">{t('sections.death')}</SectionTitle>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <DateInputField
                    id="deathDate"
                    name="deathDate"
                    label={t('date')}
                    value={deathDate}
                    onChange={setDeathDate}
                    warning={deathBeforeBirth ? t('deathBeforeBirth') : null}
                  />
                  <PlaceInput
                    id="deathPlace"
                    name="deathPlace"
                    label={t('place')}
                    value={deathPlace}
                    onChange={setDeathPlace}
                  />
                </div>
              </section>
            )}

            <section aria-labelledby="sec-notes" className="space-y-3 border-t pt-6">
              <Label id="sec-notes" htmlFor="notes" className="text-base font-semibold">
                {t('sections.notes')}
              </Label>
              <Textarea
                id="notes"
                name="notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t('notesPlaceholder')}
              />
            </section>

            {/* Desktop actions */}
            <div className="hidden gap-2 border-t pt-6 md:flex">
              <RoleGate permission={submitPermission}>
                <SubmitButton busy={loading} label={submitLabel} />
              </RoleGate>
              <Button type="button" variant="ghost" onClick={requestLeave}>
                {t('cancel')}
              </Button>
            </div>

            {/* Phone actions: pinned above the home indicator. The bottom nav
                is hidden on this route (see hidesMobileNav). */}
            <div className="fixed inset-x-0 bottom-0 z-50 flex gap-2 border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm md:hidden">
              <Button type="button" variant="outline" onClick={requestLeave} className="flex-1">
                {t('cancel')}
              </Button>
              <RoleGate permission={submitPermission}>
                <SubmitButton busy={loading} label={submitLabel} className="flex-[2]" />
              </RoleGate>
            </div>
          </form>
        </CardContent>
      </Card>

      <AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('leaveTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('leaveBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('leaveKeep')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={leave}>
              {t('leaveDiscard')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function PersonForm({ person }: PersonFormProps) {
  return (
    <Suspense fallback={null}>
      <PersonFormInner person={person} />
    </Suspense>
  );
}
