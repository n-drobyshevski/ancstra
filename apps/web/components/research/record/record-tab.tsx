'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { IntentPrefetchLink } from '@/components/ui/intent-prefetch-link';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { Pencil, Heart, Users, Link2, Trash2, Plus, UserPlus, ChevronRight } from 'lucide-react';
import type { PersonDetail, PersonListItem } from '@ancstra/shared';
import { formatGenealogicalDate } from '@ancstra/shared/date-display';
import { Linkified } from '@/lib/linkify';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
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
import { SexControl, type Sex } from '@/components/persons/sex-control';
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
  const [saving, setSaving] = useState(false);
  const [givenName, setGivenName] = useState(person.givenName);
  const [surname, setSurname] = useState(person.surname);
  const [birthDate, setBirthDate] = useState(person.birthDate ?? '');
  const [birthPlace, setBirthPlace] = useState(person.birthPlace ?? '');
  const [deathDate, setDeathDate] = useState(person.deathDate ?? '');
  const [deathPlace, setDeathPlace] = useState(person.deathPlace ?? '');
  const [isLiving, setIsLiving] = useState(person.isLiving);
  const [sex, setSex] = useState<Sex>(person.sex as Sex);
  const [notes, setNotes] = useState(person.notes ?? '');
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

  const handleSaveVitals = useCallback(async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/persons/${person.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          givenName,
          surname,
          sex,
          birthDate: birthDate || undefined,
          birthPlace: birthPlace || undefined,
          deathDate: deathDate || undefined,
          deathPlace: deathPlace || undefined,
          isLiving,
          notes: notes || undefined,
        }),
      });
      if (!res.ok) throw new Error('Save failed');
      toast.success(t('saved'));
      setEditing(false);
      router.refresh();
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }, [person.id, givenName, surname, sex, birthDate, birthPlace, deathDate, deathPlace, isLiving, notes, router, t]);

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
            <VitalsForm
              givenName={givenName}
              surname={surname}
              sex={sex}
              birthDate={birthDate}
              birthPlace={birthPlace}
              deathDate={deathDate}
              deathPlace={deathPlace}
              isLiving={isLiving}
              notes={notes}
              saving={saving}
              onGivenNameChange={setGivenName}
              onSurnameChange={setSurname}
              onSexChange={setSex}
              onBirthDateChange={setBirthDate}
              onBirthPlaceChange={setBirthPlace}
              onDeathDateChange={setDeathDate}
              onDeathPlaceChange={setDeathPlace}
              onIsLivingChange={setIsLiving}
              onNotesChange={setNotes}
              onSave={handleSaveVitals}
              onCancel={() => setEditing(false)}
            />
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
              addGroups={[{ items: [{ label: t('linkExisting'), hint: t('addSheet.linkHint'), icon: Link2, onSelect: () => openLinkDialog('spouse') }, { label: t('createNew'), hint: t('addSheet.newHint'), icon: UserPlus, onSelect: () => openCreateDialog('spouse') }] }]}
            />
            <FamilySection
              section="parents"
              icon={Users}
              people={person.parents}
              onPersonClick={setPreviewPersonId}
              addGroups={[
                ...(!hasFather ? [{ label: t('relation.father'), items: [{ label: t('linkExisting'), hint: t('addSheet.linkHint'), icon: Link2, onSelect: () => openLinkDialog('father') }, { label: t('createNew'), hint: t('addSheet.newHint'), icon: UserPlus, onSelect: () => openCreateDialog('father') }] }] : []),
                ...(!hasMother ? [{ label: t('relation.mother'), items: [{ label: t('linkExisting'), hint: t('addSheet.linkHint'), icon: Link2, onSelect: () => openLinkDialog('mother') }, { label: t('createNew'), hint: t('addSheet.newHint'), icon: UserPlus, onSelect: () => openCreateDialog('mother') }] }] : []),
              ]}
            />
            <FamilySection
              section="children"
              icon={Users}
              people={person.children}
              onPersonClick={setPreviewPersonId}
              addGroups={[{ items: [{ label: t('linkExisting'), hint: t('addSheet.linkHint'), icon: Link2, onSelect: () => openLinkDialog('child') }, { label: t('createNew'), hint: t('addSheet.newHint'), icon: UserPlus, onSelect: () => openCreateDialog('child') }] }]}
            />
            <FamilySection
              section="siblings"
              icon={Users}
              people={person.siblings}
              onPersonClick={setPreviewPersonId}
              addGroups={[{ items: [{ label: t('linkExisting'), hint: t('addSheet.linkHint'), icon: Link2, onSelect: () => openLinkDialog('sibling') }, { label: t('createNew'), hint: t('addSheet.newHint'), icon: UserPlus, onSelect: () => openCreateDialog('sibling') }] }]}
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
  const isEmpty = !hasBirth && !hasDeath && !person.notes;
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
        <span>{person.isLiving ? t('living', { sex }) : t('deceased', { sex })}</span>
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

function VitalsForm({
  givenName, surname, sex, birthDate, birthPlace, deathDate, deathPlace, isLiving, notes, saving,
  onGivenNameChange, onSurnameChange, onSexChange, onBirthDateChange, onBirthPlaceChange,
  onDeathDateChange, onDeathPlaceChange, onIsLivingChange, onNotesChange,
  onSave, onCancel,
}: {
  givenName: string; surname: string; sex: Sex; birthDate: string; birthPlace: string;
  deathDate: string; deathPlace: string; isLiving: boolean; notes: string; saving: boolean;
  onGivenNameChange: (v: string) => void; onSurnameChange: (v: string) => void;
  onSexChange: (v: Sex) => void;
  onBirthDateChange: (v: string) => void; onBirthPlaceChange: (v: string) => void;
  onDeathDateChange: (v: string) => void; onDeathPlaceChange: (v: string) => void;
  onIsLivingChange: (v: boolean) => void; onNotesChange: (v: string) => void;
  onSave: () => void; onCancel: () => void;
}) {
  const t = useTranslations('persons.detail.record.form');
  return (
    <div className="space-y-5 [&_input]:h-11 md:[&_input]:h-9">
      {/* Name */}
      <fieldset className="space-y-3">
        <legend className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('name')}</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="givenName" className="text-xs">{t('givenName')}</Label>
            <Input id="givenName" value={givenName} onChange={(e) => onGivenNameChange(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="surname" className="text-xs">{t('surname')}</Label>
            <Input id="surname" value={surname} onChange={(e) => onSurnameChange(e.target.value)} />
          </div>
        </div>
        <SexControl value={sex} onChange={onSexChange} />
      </fieldset>

      {/* Birth */}
      <fieldset className="space-y-3">
        <legend className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('birth')}</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="birthDate" className="text-xs">{t('date')}</Label>
            <Input id="birthDate" value={birthDate} onChange={(e) => onBirthDateChange(e.target.value)} placeholder={t('birthDatePlaceholder')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="birthPlace" className="text-xs">{t('place')}</Label>
            <Input id="birthPlace" value={birthPlace} onChange={(e) => onBirthPlaceChange(e.target.value)} placeholder={t('birthPlacePlaceholder')} />
          </div>
        </div>
      </fieldset>

      {/* Death */}
      <fieldset className="space-y-3">
        <legend className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('death')}</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="deathDate" className="text-xs">{t('date')}</Label>
            <Input id="deathDate" value={deathDate} onChange={(e) => onDeathDateChange(e.target.value)} placeholder={t('deathDatePlaceholder')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="deathPlace" className="text-xs">{t('place')}</Label>
            <Input id="deathPlace" value={deathPlace} onChange={(e) => onDeathPlaceChange(e.target.value)} placeholder={t('deathPlacePlaceholder')} />
          </div>
        </div>
      </fieldset>

      {/* Status + Notes */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Switch id="isLiving" checked={isLiving} onCheckedChange={onIsLivingChange} />
          <Label htmlFor="isLiving" className="text-xs">{t('isLiving')}</Label>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="notes" className="text-xs">{t('notes')}</Label>
          <Textarea id="notes" value={notes} onChange={(e) => onNotesChange(e.target.value)} rows={3} placeholder={t('notesPlaceholder')} />
        </div>
      </div>

      {/* Actions */}
      <div className="flex gap-2 pt-1">
        <Button size="sm" className="h-11 flex-1 md:h-8 md:flex-none" onClick={onSave} disabled={saving}>
          {saving ? t('saving') : t('save')}
        </Button>
        <Button variant="ghost" size="sm" className="h-11 flex-1 md:h-8 md:flex-none" onClick={onCancel}>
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
