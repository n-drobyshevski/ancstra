'use client';

import { useId, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { LinkedAs } from '@ancstra/research';
import { useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { linkFactsheets } from './link-request';

const RELATIONS: LinkedAs[] = ['parent', 'child', 'spouse', 'partner', 'sibling'];

interface SheetRef {
  id: string;
  title: string;
}

interface LinkDialogProps {
  sheet: SheetRef;
  /** Already chosen, when the link was drawn on the graph. */
  target?: SheetRef;
  /** What can be linked, when it still has to be chosen. */
  options?: SheetRef[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function LinkDialog({ sheet, target, options = [], open, onOpenChange }: LinkDialogProps) {
  const t = useTranslations('factsheet.linkDialog');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{target ? t('titleBetween') : t('title')}</DialogTitle></DialogHeader>
        <LinkForm sheet={sheet} target={target} options={options} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function LinkForm({ sheet, target, options, onDone }: { sheet: SheetRef; target?: SheetRef; options: SheetRef[]; onDone: () => void }) {
  const t = useTranslations('factsheet.linkDialog');
  const tl = useTranslations('factsheet.links');
  const tr = useTranslations('research.linkedAs');
  const id = useId();
  const locale = useLocale();
  const { pending, run } = useAction();
  const [other, setOther] = useState<SheetRef | null>(target ?? null);
  const [as, setAs] = useState<LinkedAs | null>(null);
  const [query, setQuery] = useState('');
  const needle = query.trim().toLocaleLowerCase(locale);
  const found = options.filter((o) => o.title.toLocaleLowerCase(locale).includes(needle));

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!other || !as) return;
        run(() => linkFactsheets(sheet.id, other.id, as), {
          onDone: () => { toast.success(tl('linked')); onDone(); },
          explain: (code) => (code === 'duplicate' ? t('duplicate') : undefined),
        });
      }}
    >
      {!target && (
        <div className="grid gap-1.5">
          <p className="font-medium">{t('sheet')}</p>
          <Command shouldFilter={false} label={t('sheet')} className="h-auto rounded-lg border border-input">
            <CommandInput value={query} onValueChange={setQuery} placeholder={t('search')} />
            <CommandList className="max-h-44">
              <CommandEmpty>{t('none')}</CommandEmpty>
              {found.map((o) => (
                <CommandItem key={o.id} value={o.id} onSelect={() => setOther(o)} data-checked={o.id === other?.id}>
                  <span className="min-w-0 truncate">{o.title}</span>
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </div>
      )}
      <div className="grid gap-1.5">
        <p id={`${id}-as`} className="font-medium wrap-break-word">
          {other ? t('isOf', { other: other.title, title: sheet.title }) : t('relation')}
        </p>
        <RadioGroup aria-labelledby={`${id}-as`} value={as ?? ''} onValueChange={(v) => setAs(v as LinkedAs)} className="flex flex-wrap gap-x-5 gap-y-1">
          {RELATIONS.map((r) => (
            <label key={r} htmlFor={`${id}-${r}`} className="flex cursor-pointer items-center gap-2 py-1 max-md:min-h-11">
              <RadioGroupItem value={r} id={`${id}-${r}`} />
              {tr(r)}
            </label>
          ))}
        </RadioGroup>
      </div>
      <DialogFooter>
        <Button type="submit" disabled={!other || !as || pending}>{t('submit')}</Button>
      </DialogFooter>
    </form>
  );
}
