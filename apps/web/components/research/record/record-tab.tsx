'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { IntentPrefetchLink } from '@/components/ui/intent-prefetch-link';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { Pencil, Heart, Users, Link2, Trash2, Plus, UserPlus, ChevronRight } from 'lucide-react';
import type { PersonDetail, PersonListItem } from '@ancstra/shared';
import { formatGenealogicalDate } from '@ancstra/shared/date-display';
import { livingStatus } from '@ancstra/shared/living';
import { Linkified } from '@/lib/linkify';
import { personDetailCache } from '@/lib/tree/person-detail-cache';
import { personEditBody, personEditConflict, personFieldValues, type PersonField, type PersonFieldValues } from '@/lib/persons/edit-diff';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { PersonPortrait } from '@/components/photos/person-portrait';
import {
  PersonLinkDialog,
  type RelationType,
} from '@/components/person-link-dialog';
import { PersonCreateDialog } from '@/components/person-create-dialog';
import { AddRelativeMenu, type AddMenuGroup } from '@/components/add-relative-menu';
import { cn } from '@/lib/utils';
import { PersonPreviewPanel } from './person-preview-panel';
import { ResearchLinksPanel } from '../research-links-panel';
import { personLinkContext } from '@/lib/research/link-context';
import { LivingControl } from '@/components/persons/living-control';
import { SexControl } from '@/components/persons/sex-control';
import { UnconfirmedSwitch } from '@/components/tree/unconfirmed-switch';
import { UnconfirmedNotice } from '@/components/tree/unconfirmed-notice';
import { PersonPhotosCard } from '@/components/photos/person-photos';

interface RecordTabProps {
  person: PersonDetail;
}

type Section = 'spouses' | 'parents' | 'children' | 'siblings';
type RelationKey =
  | 'husband' | 'wife' | 'spouse' | 'father' | 'mother' | 'parent'
  | 'son' | 'daughter' | 'child' | 'brother' | 'sister' | 'sibling';

/** What a relative is to this person, from the section and their sex. */
const RELATION_BY_SEX: Record<Section, Record<'M' | 'F' | 'U', RelationKey>> = {
  spouses: { M: 'husband', F: 'wife', U: 'spouse' },
  parents: { M: 'father', F: 'mother', U: 'parent' },
  children: { M: 'son', F: 'daughter', U: 'child' },
  siblings: { M: 'brother', F: 'sister', U: 'sibling' },
};

const SEX_EDGE: Record<string, string> = {
  M: 'bg-[var(--sex-male)]',
  F: 'bg-[var(--sex-female)]',
  U: 'bg-[var(--sex-unknown)]',
};

export function RecordTab({ person }: RecordTabProps) {
  const router = useRouter();
  const t = useTranslations('persons.detail.record');
  const tDetail = useTranslations('persons.detail');

  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [linkDialog, setLinkDialog] = useState<{
    open: boolean;
    relation: RelationType;
  }>({ open: false, relation: 'spouse' });
  const [createDialog, setCreateDialog] = useState<{
    open: boolean;
    relation: RelationType;
  }>({ open: false, relation: 'spouse' });
  const [previewPersonId, setPreviewPersonId] = useState<string | null>(null);

  const openLinkDialog = useCallback((relation: RelationType) => {
    setLinkDialog({ open: true, relation });
  }, []);

  const openCreateDialog = useCallback((relation: RelationType) => {
    setCreateDialog({ open: true, relation });
  }, []);

  const handleDelete = useCallback(async () => {
    setDeleting(true);
    try {
      const res = await fetch(`/api/persons/${person.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Delete failed');
      toast.success(t('deleted'));
      router.push('/persons');
    } catch {
      toast.error(t('deleteFailed'));
      setDeleting(false);
    }
  }, [person.id, router, t]);

  const fullName = [person.prefix, person.givenName, person.surname, person.suffix]
    .filter(Boolean)
    .join(' ');

  const hasFather = person.parents.some((p) => p.sex === 'M');
  const hasMother = person.parents.some((p) => p.sex === 'F');

  return (
    // Phones read top to bottom: vitals, photos, family, then delete last. Desktop
    // puts family and research links in one right-hand column next to vitals,
    // photos and delete. The last row takes the spare height, so a long column
    // on one side leaves no gaps between the cards on the other.
    <div className="space-y-4 md:space-y-6">
      {person.ruledOut && (
        <UnconfirmedNotice
          className="rounded-lg border bg-muted/40 px-4 py-3"
          personId={person.id}
          name={fullName}
          ruledOut={person.ruledOut}
        />
      )}
      <div className="grid gap-4 md:gap-6 lg:grid-cols-2 lg:grid-rows-[auto_auto_1fr] lg:items-start">
        <Card className="gap-4 py-4 md:gap-6 md:py-6">
          <CardHeader className="flex flex-row items-center justify-between px-4 md:px-6">
            <CardTitle className="text-base">{t('vitals')}</CardTitle>
            {!editing && (
              <Button variant="ghost" size="sm" className="-mr-2 h-9" onClick={() => setEditing(true)}>
                <Pencil className="mr-1.5 size-3.5" aria-hidden />
                {tDetail('edit')}
              </Button>
            )}
          </CardHeader>
          <CardContent className="px-4 md:px-6">
            {editing ? (
              <VitalsForm person={person} onClose={() => setEditing(false)} />
            ) : (
              <VitalsView person={person} />
            )}
          </CardContent>
        </Card>

        <PersonPhotosCard personId={person.id} personName={fullName} />

        <div className="grid min-w-0 gap-4 md:gap-6 lg:col-start-2 lg:row-span-3 lg:row-start-1">
          <Card className="gap-4 py-4 md:gap-6 md:py-6">
            <CardHeader className="px-4 md:px-6">
              <CardTitle className="text-base">{t('family')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5 px-4 md:px-6">
              <FamilySection
                section="spouses"
                icon={Heart}
                people={person.spouses}
                onPersonClick={setPreviewPersonId}
                addGroups={person.ruledOut ? [] : [{ items: [{ label: t('linkExisting'), hint: t('addSheet.linkHint'), icon: Link2, onSelect: () => openLinkDialog('spouse') }, { label: t('createNew'), hint: t('addSheet.newHint'), icon: UserPlus, onSelect: () => openCreateDialog('spouse') }] }]}
              />
              <FamilySection
                section="parents"
                icon={Users}
                people={person.parents}
                onPersonClick={setPreviewPersonId}
                addGroups={person.ruledOut ? [] : [
                  ...(!hasFather ? [{ label: t('relation.father'), items: [{ label: t('linkExisting'), hint: t('addSheet.linkHint'), icon: Link2, onSelect: () => openLinkDialog('father') }, { label: t('createNew'), hint: t('addSheet.newHint'), icon: UserPlus, onSelect: () => openCreateDialog('father') }] }] : []),
                  ...(!hasMother ? [{ label: t('relation.mother'), items: [{ label: t('linkExisting'), hint: t('addSheet.linkHint'), icon: Link2, onSelect: () => openLinkDialog('mother') }, { label: t('createNew'), hint: t('addSheet.newHint'), icon: UserPlus, onSelect: () => openCreateDialog('mother') }] }] : []),
                ]}
              />
              <FamilySection
                section="children"
                icon={Users}
                people={person.children}
                onPersonClick={setPreviewPersonId}
                addGroups={person.ruledOut ? [] : [{ items: [{ label: t('linkExisting'), hint: t('addSheet.linkHint'), icon: Link2, onSelect: () => openLinkDialog('child') }, { label: t('createNew'), hint: t('addSheet.newHint'), icon: UserPlus, onSelect: () => openCreateDialog('child') }] }]}
              />
              <FamilySection
                section="siblings"
                icon={Users}
                people={person.siblings}
                onPersonClick={setPreviewPersonId}
                addGroups={person.ruledOut ? [] : [{ items: [{ label: t('linkExisting'), hint: t('addSheet.linkHint'), icon: Link2, onSelect: () => openLinkDialog('sibling') }, { label: t('createNew'), hint: t('addSheet.newHint'), icon: UserPlus, onSelect: () => openCreateDialog('sibling') }] }]}
              />
            </CardContent>
          </Card>

          <Card className="gap-4 py-4 md:gap-6 md:py-6">
            <CardContent className="min-w-0 px-4 md:px-6">
              <ResearchLinksPanel context={personLinkContext(person)} isLiving={person.isLiving} />
            </CardContent>
          </Card>
        </div>

        {/* Delete: last on phones, under vitals and photos on desktop. */}
        <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-destructive/20 px-4 py-3 lg:col-start-1">
          <p className="text-xs text-muted-foreground">{t('deleteHint')}</p>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-9 shrink-0 text-destructive hover:text-destructive"
                disabled={deleting}
              >
                <Trash2 className="mr-1 size-3.5" aria-hidden />
                {deleting ? t('deleting') : t('delete')}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('deleteTitle', { name: fullName })}</AlertDialogTitle>
                <AlertDialogDescription>{t('deleteBody')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={handleDelete}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  {t('delete')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>

        {/* Shared link dialog — opens with contextual relation type */}
        <PersonLinkDialog
          open={linkDialog.open}
          onOpenChange={(open) => setLinkDialog((prev) => ({ ...prev, open }))}
          personId={person.id}
          personName={fullName}
          personSex={person.sex}
          relationType={linkDialog.relation}
          onLinked={() => router.refresh()}
        />

        {/* Shared create dialog — quick-add new person and link */}
        <PersonCreateDialog
          open={createDialog.open}
          onOpenChange={(open) => setCreateDialog((prev) => ({ ...prev, open }))}
          personId={person.id}
          personName={fullName}
          personSex={person.sex}
          relationType={createDialog.relation}
          onCreated={() => router.refresh()}
        />

        {/* Person preview side panel */}
        <PersonPreviewPanel
          personId={previewPersonId}
          open={previewPersonId !== null}
          onOpenChange={(open) => { if (!open) setPreviewPersonId(null); }}
        />
      </div>
    </div>
  );
}

/* ── Vitals View ── */

/**
 * Label and value rows, as in a phone's contact card. The name and sex are
 * in the header above, so they aren't repeated here.
 */
function VitalsView({ person }: { person: PersonDetail }) {
  const locale = useLocale();
  const t = useTranslations('persons.detail.record');
  const hasBirth = person.birthDate || person.birthPlace;
  const hasDeath = person.deathDate || person.deathPlace;
  // A death on record or a birth date below speaks for itself.
  const basis = person.livingSource === 'relatives' || person.livingSource === 'stated' ? person.livingSource : null;
  const isEmpty = !hasBirth && !hasDeath && !person.notes && !basis && !person.unconfirmed;
  const sex = person.sex;

  if (isEmpty) {
    return (
      <div className="py-4 text-sm text-muted-foreground">
        <p>{t('emptyTitle')}</p>
        <p className="mt-0.5 text-xs">{t('emptyHint')}</p>
      </div>
    );
  }

  return (
    <dl className="divide-y text-sm">
      {hasBirth && (
        <VitalRow label={t('born', { sex })}>
          {person.birthDate && <span className="tabular-nums">{formatGenealogicalDate(person.birthDate, locale)}</span>}
          {person.birthPlace && <span className="text-muted-foreground">{person.birthPlace}</span>}
        </VitalRow>
      )}
      {hasDeath && (
        <VitalRow label={t('died', { sex })}>
          {person.deathDate && <span className="tabular-nums">{formatGenealogicalDate(person.deathDate, locale)}</span>}
          {person.deathPlace && <span className="text-muted-foreground">{person.deathPlace}</span>}
        </VitalRow>
      )}
      <VitalRow label={t('sex')}>
        <span>{t(`sexValues.${sex}`)}</span>
      </VitalRow>
      <VitalRow label={t('status')}>
        <span>{t(livingStatus(person), { sex })}</span>
        {basis && <span className="text-xs text-muted-foreground">{t(`statusBasis.${basis}`)}</span>}
        {person.unconfirmed && !person.ruledOut && <UnconfirmedNotice className="mt-1" personId={person.id} name={`${person.givenName ?? ''} ${person.surname ?? ''}`.trim()} />}
      </VitalRow>
      {person.notes && (
        <div className="py-2.5">
          <dt className="text-xs text-muted-foreground">{t('notes')}</dt>
          <dd className="mt-1 whitespace-pre-wrap break-words"><Linkified text={person.notes} /></dd>
        </div>
      )}
    </dl>
  );
}

function VitalRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2.5 first:pt-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-col break-words">{children}</dd>
    </div>
  );
}

/* ── Vitals Form ── */

/** Mounted while editing, so it starts from the values shown at that moment. */
function VitalsForm({ person, onClose }: { person: PersonDetail; onClose: () => void }) {
  const t = useTranslations('persons.detail.record.form');
  const tRecord = useTranslations('persons.detail.record');
  const tLiving = useTranslations('persons.livingControl.options');
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [initial, setInitial] = useState(() => personFieldValues(person));
  const [values, setValues] = useState(initial);
  // Fields someone else changed meanwhile. `initial` then holds their value,
  // so saving again confirms this user's.
  const [conflicts, setConflicts] = useState<PersonField[]>([]);

  const set = <F extends PersonField>(field: F, value: PersonFieldValues[F]) =>
    setValues((prev) => ({ ...prev, [field]: value }));

  const save = async () => {
    const body = personEditBody(initial, values);
    if (!body) {
      onClose();
      // Agreeing with the other person's value leaves nothing to save, but the page still shows the old one.
      if (conflicts.length > 0) router.refresh();
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/persons/${person.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const conflict = personEditConflict(res.status, await res.json().catch(() => null));
      if (conflict) {
        const theirs = personFieldValues(conflict.current);
        setInitial((prev) => ({ ...prev, ...Object.fromEntries(conflict.fields.map((f) => [f, theirs[f]])) }));
        setConflicts(conflict.fields);
        toast.error(t('conflictToast'));
        document.getElementById(conflict.fields[0])?.focus();
        return;
      }
      if (!res.ok) throw new Error('Save failed');
      personDetailCache.invalidate(person.id);
      toast.success(tRecord('saved'));
      onClose();
      router.refresh();
    } catch {
      toast.error(tRecord('saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    onClose();
    if (conflicts.length > 0) router.refresh();
  };

  const conflictNote = (field: PersonField) => {
    if (!conflicts.includes(field)) return null;
    const theirs = initial[field];
    const value =
      field === 'sex' ? tRecord(`sexValues.${initial.sex}`)
      : field === 'isLiving' ? tLiving(theirs === null ? 'dates' : theirs ? 'living' : 'deceased')
      : String(theirs);
    return (
      <p id={`${field}-conflict`} className="whitespace-pre-wrap break-words text-xs text-destructive">
        {t('conflict', { kind: value ? 'other' : 'cleared', value })}
      </p>
    );
  };
  const conflictProps = (field: PersonField) =>
    conflicts.includes(field) ? { 'aria-invalid': true, 'aria-describedby': `${field}-conflict` } : {};

  const textField = (field: 'givenName' | 'surname' | 'birthDate' | 'birthPlace' | 'deathDate' | 'deathPlace', label: string, placeholder?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={field} className="text-xs">{label}</Label>
      <Input id={field} value={values[field]} onChange={(e) => set(field, e.target.value)} placeholder={placeholder} {...conflictProps(field)} />
      {conflictNote(field)}
    </div>
  );

  return (
    <div className="space-y-5 [&_input]:h-11 md:[&_input]:h-9">
      {/* Name */}
      <fieldset className="space-y-3">
        <legend className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('name')}</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {textField('givenName', t('givenName'))}
          {textField('surname', t('surname'))}
        </div>
        <SexControl value={values.sex} onChange={(v) => set('sex', v)} />
        {conflictNote('sex')}
      </fieldset>

      {/* Birth */}
      <fieldset className="space-y-3">
        <legend className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('birth')}</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {textField('birthDate', t('date'), t('birthDatePlaceholder'))}
          {textField('birthPlace', t('place'), t('birthPlacePlaceholder'))}
        </div>
      </fieldset>

      {/* Death */}
      <fieldset className="space-y-3">
        <legend className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('death')}</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {textField('deathDate', t('date'), t('deathDatePlaceholder'))}
          {textField('deathPlace', t('place'), t('deathPlacePlaceholder'))}
        </div>
      </fieldset>

      {/* Status + Notes */}
      <div className="space-y-3">
        <div className="space-y-1.5">
          <LivingControl
            value={values.isLiving}
            onChange={(v) => set('isLiving', v)}
            deathRecorded={values.deathDate.trim() !== ''}
            hint={initial.isLiving === null
              ? t(`livingFrom.${livingStatus(person)}`, { source: person.livingSource ?? 'none' })
              : t('livingFrom.later')}
            invalid={conflicts.includes('isLiving')}
            describedBy={conflicts.includes('isLiving') ? 'isLiving-conflict' : undefined}
            labelClassName="text-xs"
          />
          {conflictNote('isLiving')}
        </div>
        {!person.ruledOut && <UnconfirmedSwitch checked={values.unconfirmed} onCheckedChange={(v) => set('unconfirmed', v)} />}
        <div className="space-y-1.5">
          <Label htmlFor="notes" className="text-xs">{t('notes')}</Label>
          <Textarea id="notes" value={values.notes} onChange={(e) => set('notes', e.target.value)} rows={3} placeholder={t('notesPlaceholder')} {...conflictProps('notes')} />
          {conflictNote('notes')}
        </div>
      </div>

      {/* Actions */}
      <div className="flex gap-2 pt-1">
        <Button size="sm" className="h-11 flex-1 md:h-8 md:flex-none" onClick={() => void save()} disabled={saving}>
          {saving ? t('saving') : t('save')}
        </Button>
        <Button variant="ghost" size="sm" className="h-11 flex-1 md:h-8 md:flex-none" onClick={cancel}>
          {t('cancel')}
        </Button>
      </div>
    </div>
  );
}

/* ── Family Section ── */


/**
 * One kind of relative. A single Add menu replaces the pair of small
 * "Link existing" / "+ New" buttons each section used to carry.
 */
function FamilySection({
  section,
  icon: Icon,
  people,
  addGroups,
  onPersonClick,
}: {
  section: Section;
  icon: React.ComponentType<{ className?: string }>;
  people: PersonListItem[];
  addGroups: AddMenuGroup[];
  onPersonClick?: (personId: string) => void;
}) {
  const t = useTranslations('persons.detail.record');
  const title = t(`sections.${section}`);
  return (
    <section className="space-y-1" aria-label={title}>
      <div className="flex items-center gap-2">
        <Icon className="size-4 text-muted-foreground" aria-hidden />
        <h3 className="text-sm font-medium">{title}</h3>
        {people.length > 0 && (
          <span className="text-xs tabular-nums text-muted-foreground">{people.length}</span>
        )}
        {addGroups.length > 0 && (
          <AddRelativeMenu
            title={t('addSheet.title', { section })}
            groups={addGroups}
            trigger={
              <Button
                variant="ghost"
                size="sm"
                className="-mr-2 ml-auto h-11 text-muted-foreground md:h-9"
                aria-label={t('addTo', { section: title })}
              >
                <Plus className="size-4" aria-hidden />
                {t('add')}
              </Button>
            }
          />
        )}
      </div>

      {people.length > 0 ? (
        <ul>
          {people.map((p) => (
            <PersonRow
              key={p.id}
              person={p}
              relation={t(`relation.${RELATION_BY_SEX[section][p.sex] ?? RELATION_BY_SEX[section].U}`)}
              onPersonClick={onPersonClick}
            />
          ))}
        </ul>
      ) : (
        <p className="pb-1 pl-6 text-sm text-muted-foreground">{t(`empty.${section}`)}</p>
      )}
    </section>
  );
}

/** Name on the first line; relation and birth year on the second. */
function PersonRow({
  person,
  relation,
  onPersonClick,
}: {
  person: PersonListItem;
  relation: string;
  onPersonClick?: (personId: string) => void;
}) {
  const locale = useLocale();
  const tDetail = useTranslations('persons.detail');
  const name = `${person.givenName} ${person.surname}`.trim();
  const born = person.birthDate ? tDetail('born', { date: formatGenealogicalDate(person.birthDate, locale) }) : null;

  return (
    <li>
      <IntentPrefetchLink
        href={`/persons/${person.id}`}
        onClick={(e) => {
          // Let modifier-clicks through for "open in new tab"
          if (e.ctrlKey || e.metaKey || e.shiftKey) return;
          if (onPersonClick) {
            e.preventDefault();
            onPersonClick(person.id);
          }
        }}
        className="group -mx-2 flex min-h-12 items-stretch gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-muted/60 active:bg-muted/60"
      >
        <span aria-hidden className={cn('my-0.5 w-1 shrink-0 rounded-full', SEX_EDGE[person.sex] ?? SEX_EDGE.U)} />
        <span className="flex min-w-0 flex-1 flex-col justify-center">
          <span className="truncate text-sm">{name}</span>
          <span className="truncate text-xs text-muted-foreground">
            {relation}
            {born && <span aria-hidden> · </span>}
            {born && <span className="tabular-nums">{born}</span>}
          </span>
        </span>
        <PersonPortrait personId={person.id} className="size-9 self-center" />
        <ChevronRight className="size-4 shrink-0 self-center text-muted-foreground/50" aria-hidden />
      </IntentPrefetchLink>
    </li>
  );
}
