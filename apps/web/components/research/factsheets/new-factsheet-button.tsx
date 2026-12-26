'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { send, useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useRouter } from '@/i18n/navigation';

export function NewFactsheetButton() {
  const t = useTranslations('factsheet');
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline">{t('new')}</Button></DialogTrigger>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('create.title')}</DialogTitle></DialogHeader>
        <NewFactsheetForm onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function NewFactsheetForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations('factsheet.create');
  const id = useId();
  const router = useRouter();
  const { pending, run } = useAction();
  const [title, setTitle] = useState('');

  const create = () => run(async () => {
    const sheet = await send<{ id: string }>('/api/research/factsheets', { title: title.trim() });
    router.push(`/research/factsheets?fs=${sheet.id}`);
  }, { onDone });

  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (title.trim()) create(); }}>
      <div className="grid gap-1.5">
        <Label htmlFor={id}>{t('name')}</Label>
        <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('placeholder')} maxLength={300} required autoFocus />
      </div>
      <DialogFooter>
        <Button type="submit" disabled={!title.trim() || pending}>{t(pending ? 'creating' : 'submit')}</Button>
      </DialogFooter>
    </form>
  );
}
