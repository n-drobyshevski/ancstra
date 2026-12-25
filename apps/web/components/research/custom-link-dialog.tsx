'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import {
  LINK_PLACEHOLDERS,
  REGION_LABELS,
  CATEGORY_LABELS,
  buildLinkUrl,
  validateUrlTemplate,
  type ResearchLinkRegion,
  type ResearchLinkCategory,
} from '@ancstra/research/links';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  saveCustomLink,
  deleteCustomLink,
  type CustomResearchLink,
} from '@/lib/research/links-client';

// Labels come from the `settings.sources.customLinks` next-intl messages (en + ru),
// so the same dialogs work in Settings and in the research panel.

const SAMPLE = { given: 'Ivan', surname: 'Ivanov', birthYear: 1890, place: 'Minsk' };
const URL_EXAMPLE = 'https://example.com/search?name={fullName}&year={birthYear}';
const REGIONS = Object.keys(REGION_LABELS) as ResearchLinkRegion[];
const CATEGORIES = Object.keys(CATEGORY_LABELS) as ResearchLinkCategory[];

interface FormState {
  name: string;
  urlTemplate: string;
  region: ResearchLinkRegion;
  category: ResearchLinkCategory;
  notes: string;
}
const EMPTY_FORM: FormState = { name: '', urlTemplate: '', region: 'web', category: 'web', notes: '' };

/** Add/edit dialog for a custom research link. Caller controls mounting (render only while open). */
export function CustomLinkDialog({
  link,
  onClose,
  onSaved,
}: {
  link: CustomResearchLink | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const t = useTranslations('settings.sources.customLinks');
  const [form, setForm] = useState<FormState>(
    link
      ? { name: link.name, urlTemplate: link.urlTemplate, region: link.region, category: link.category, notes: link.notes ?? '' }
      : EMPTY_FORM,
  );
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);

  const urlError = form.urlTemplate ? validateUrlTemplate(form.urlTemplate) : null;
  const valid = form.name.trim() !== '' && form.urlTemplate.trim() !== '' && !urlError;
  const preview = useMemo(
    () => (form.urlTemplate && !urlError ? buildLinkUrl(form.urlTemplate.trim(), SAMPLE) : ''),
    [form.urlTemplate, urlError],
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!valid) return;
    setSaving(true);
    try {
      await saveCustomLink(
        {
          name: form.name.trim(),
          urlTemplate: form.urlTemplate.trim(),
          region: form.region,
          category: form.category,
          notes: form.notes.trim() || null,
        },
        link?.id,
      );
      toast.success(t('saved'));
      await onSaved();
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'Request failed' ? err.message : t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{link ? t('editTitle') : t('addTitle')}</DialogTitle>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="cl-name">{t('name')}</Label>
            <Input id="cl-name" value={form.name} maxLength={120} placeholder={t('namePlaceholder')} onChange={(e) => set('name', e.target.value)} aria-invalid={touched && !form.name.trim()} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cl-url">{t('urlTemplate')}</Label>
            <Input id="cl-url" value={form.urlTemplate} placeholder={URL_EXAMPLE} onChange={(e) => set('urlTemplate', e.target.value)} aria-invalid={!!urlError} aria-describedby="cl-url-help" className="font-mono text-xs" />
            {urlError && <p className="text-xs text-destructive" role="alert">{urlError}</p>}
            <p id="cl-url-help" className="text-xs text-muted-foreground">
              {t('placeholdersHelp')}{' '}
              {LINK_PLACEHOLDERS.map((p) => (
                <code key={p} className="mr-1 rounded bg-muted px-1">{`{${p}}`}</code>
              ))}
            </p>
            {preview && (
              <p className="break-all rounded-md bg-muted/50 px-2 py-1.5 text-xs">
                <span className="text-muted-foreground">{t('preview')}: </span>
                <span className="font-mono">{preview}</span>
              </p>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cl-region">{t('region')}</Label>
              <Select value={form.region} onValueChange={(v) => set('region', v as ResearchLinkRegion)}>
                <SelectTrigger id="cl-region" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {REGIONS.map((r) => <SelectItem key={r} value={r}>{t(`regions.${r}`)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cl-category">{t('category')}</Label>
              <Select value={form.category} onValueChange={(v) => set('category', v as ResearchLinkCategory)}>
                <SelectTrigger id="cl-category" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{t(`categoriesList.${c}`)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cl-notes">{t('notes')}</Label>
            <Textarea id="cl-notes" value={form.notes} maxLength={500} rows={2} onChange={(e) => set('notes', e.target.value)} />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" disabled={saving || (touched && !valid)}>
              {saving && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              {t('save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Confirm-delete dialog. Render with `link` set to open it. */
export function DeleteLinkDialog({
  link,
  onClose,
  onDeleted,
}: {
  link: CustomResearchLink | null;
  onClose: () => void;
  onDeleted: () => void | Promise<void>;
}) {
  const t = useTranslations('settings.sources.customLinks');

  async function confirmDelete() {
    if (!link) return;
    try {
      await deleteCustomLink(link.id);
      toast.success(t('deleted'));
      await onDeleted();
    } catch {
      toast.error(t('deleteFailed'));
    } finally {
      onClose();
    }
  }

  return (
    <AlertDialog open={link !== null} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('deleteTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('deleteDescription', { name: link?.name ?? '' })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
          <AlertDialogAction
            onClick={confirmDelete}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {t('delete')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
