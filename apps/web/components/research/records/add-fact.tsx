'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { FACT_SEX_VALUES, FACT_TYPES, type FactType } from '@ancstra/db/vocab';
import { useFactTypeLabel, useFactValue } from '@/components/research/shared/labels';
import { send, useAction } from '@/components/research/shared/use-action';
import { PersonPicker, type PickedPerson } from '@/components/research/threads/person-picker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { suggestFactType } from '@/lib/research/suggest-fact-type';

/** Those the record already speaks about. */
export interface FactSubjects {
  people: PickedPerson[];
  factsheets: Array<{ id: string; title: string }>;
}

interface AddFactProps {
  recordId: string;
  subjects: FactSubjects;
  /** Words selected in the text, and the words before them. */
  from?: { quote: string; before: string } | null;
}

export function AddFactButton({ recordId, subjects }: AddFactProps) {
  const t = useTranslations('research.records.fact');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>{t('add')}</Button>
      <AddFactDialog recordId={recordId} subjects={subjects} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function AddFactDialog({ open, onOpenChange, ...props }: AddFactProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations('research.records.fact');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('add')}</DialogTitle></DialogHeader>
        <AddFactForm {...props} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

const CONFIDENCE = ['high', 'medium', 'low'] as const;
/** Longer selections are sentences; the value is then typed by hand. */
const MAX_VALUE_FROM_QUOTE = 80;

function AddFactForm({ recordId, subjects, from, onDone }: AddFactProps & { onDone: () => void }) {
  const t = useTranslations('research.records.fact');
  const tr = useTranslations('research');
  const id = useId();
  const typeLabel = useFactTypeLabel();
  const valueText = useFactValue();
  const { pending, run } = useAction();

  const known = [
    ...subjects.people.map((p) => ({ key: `p:${p.id}`, label: p.name, about: { personId: p.id } })),
    ...subjects.factsheets.map((s) => ({ key: `f:${s.id}`, label: t('onFactsheet', { title: s.title }), about: { factsheetId: s.id } })),
  ];
  const [quote, setQuote] = useState(from?.quote ?? '');
  const [type, setType] = useState<FactType | ''>(from ? suggestFactType(from.quote, from.before) ?? '' : '');
  const [value, setValue] = useState(from && from.quote.length <= MAX_VALUE_FROM_QUOTE ? from.quote.replace(/\s+/g, ' ') : '');
  const [who, setWho] = useState(known[0]?.key ?? 'tree');
  const [person, setPerson] = useState<PickedPerson | null>(null);
  const [name, setName] = useState('');
  const [confidence, setConfidence] = useState<(typeof CONFIDENCE)[number]>('medium');

  const about = known.find((k) => k.key === who)?.about
    ?? (who === 'tree' ? person && { personId: person.id } : name.trim() ? { newName: name.trim() } : null);
  const pickType = (next: FactType) => {
    setType(next);
    // The words of the text are not one of the three codes.
    if (next === 'sex' && !(FACT_SEX_VALUES as readonly string[]).includes(value)) setValue('');
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!type || !value.trim() || !about) return;
        run(() => send(`/api/research/items/${recordId}/facts`, { type, value, quote: quote.trim() || undefined, confidence, about }), {
          onDone: () => { toast.success(t('added')); onDone(); },
          explain: (code) => (t.has(`problem.${code as 'quote_not_in_text'}`) ? t(`problem.${code as 'quote_not_in_text'}`) : undefined),
        });
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-q`}>{t('quote')}</Label>
        <Textarea id={`${id}-q`} value={quote} onChange={(e) => setQuote(e.target.value)} rows={3} maxLength={5000} aria-describedby={`${id}-qh`} className="max-h-40" />
        <p id={`${id}-qh`} className="text-sm text-muted-foreground">{t('quoteHelp')}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid content-start gap-1.5">
          <Label htmlFor={`${id}-t`}>{t('type')}</Label>
          <Select value={type} onValueChange={(v) => pickType(v as FactType)}>
            <SelectTrigger id={`${id}-t`} className="w-full"><SelectValue placeholder={t('chooseType')} /></SelectTrigger>
            <SelectContent>
              {FACT_TYPES.map((f) => <SelectItem key={f} value={f}>{typeLabel(f)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="grid content-start gap-1.5">
          <Label htmlFor={`${id}-v`}>{t('value')}</Label>
          {type === 'sex'
            ? (
              <Select value={value} onValueChange={setValue}>
                <SelectTrigger id={`${id}-v`} className="w-full"><SelectValue placeholder={t('chooseType')} /></SelectTrigger>
                <SelectContent>{FACT_SEX_VALUES.map((s) => <SelectItem key={s} value={s}>{valueText('sex', s)}</SelectItem>)}</SelectContent>
              </Select>
            )
            : <Input id={`${id}-v`} value={value} onChange={(e) => setValue(e.target.value)} maxLength={500} />}
        </div>
      </div>
      <div className="grid gap-1.5">
        <p id={`${id}-w`} className="text-sm font-medium">{t('about')}</p>
        <RadioGroup aria-labelledby={`${id}-w`} value={who} onValueChange={setWho} className="gap-0">
          {[...known, { key: 'tree', label: t(known.length > 0 ? 'someoneElseInTree' : 'someoneInTree') }, { key: 'new', label: t('someoneNew') }].map((o) => (
            <label key={o.key} htmlFor={`${id}-${o.key}`} className="flex min-h-8 cursor-pointer items-center gap-2 text-sm max-md:min-h-11">
              <RadioGroupItem value={o.key} id={`${id}-${o.key}`} />
              <span className="min-w-0 wrap-break-word">{o.label}</span>
            </label>
          ))}
        </RadioGroup>
        {who === 'tree' && <PersonPicker value={person} onChange={setPerson} />}
        {who === 'new' && <Input value={name} onChange={(e) => setName(e.target.value)} aria-label={t('newName')} placeholder={t('newName')} maxLength={200} />}
      </div>
      <div className="grid gap-1.5">
        <p id={`${id}-c`} className="text-sm font-medium">{t('confidence')}</p>
        <RadioGroup
          aria-labelledby={`${id}-c`} value={confidence}
          onValueChange={(v) => setConfidence(v as typeof confidence)} className="flex flex-wrap gap-x-5 gap-y-0"
        >
          {CONFIDENCE.map((c) => (
            <label key={c} htmlFor={`${id}-${c}`} className="flex min-h-8 cursor-pointer items-center gap-2 text-sm max-md:min-h-11">
              <RadioGroupItem value={c} id={`${id}-${c}`} />
              {t(`level.${c}`)}
            </label>
          ))}
        </RadioGroup>
      </div>
      <DialogFooter>
        <Button type="submit" disabled={!type || !value.trim() || !about || pending}>{tr(pending ? 'saving' : 'save')}</Button>
      </DialogFooter>
    </form>
  );
}
