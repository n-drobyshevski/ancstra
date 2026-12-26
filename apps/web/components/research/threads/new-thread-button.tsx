'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { send, useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useRouter } from '@/i18n/navigation';
import { useActiveThread } from '@/lib/research/active-thread';
import { PersonPicker, type PickedPerson } from './person-picker';

export function NewThreadButton() {
  const t = useTranslations('research.threads');
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button>{t('new')}</Button></DialogTrigger>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('create.title')}</DialogTitle></DialogHeader>
        <NewThreadForm />
      </DialogContent>
    </Dialog>
  );
}

function NewThreadForm() {
  const t = useTranslations('research.threads.create');
  const id = useId();
  const router = useRouter();
  const { setActive } = useActiveThread();
  const { pending, run } = useAction();
  const [title, setTitle] = useState('');
  const [person, setPerson] = useState<PickedPerson | null>(null);
  const [summary, setSummary] = useState('');

  const create = () => run(async () => {
    const thread = await send<{ id: string }>('/api/research/threads', {
      title: title.trim(), seedPersonId: person?.id, summary: summary.trim() || undefined,
    });
    // Whoever writes down a question is about to work on it. If this fails the
    // thread still exists and its page offers the same.
    await setActive(thread.id).catch(() => {});
    router.push(`/research/threads/${thread.id}`);
  }, { refresh: false });

  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (title.trim()) create(); }}>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-q`}>{t('question')}</Label>
        <Input id={`${id}-q`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('questionPlaceholder')} required autoFocus />
      </div>
      <div className="grid gap-1.5">
        <p className="text-sm font-medium">{t('person')}</p>
        <PersonPicker value={person} onChange={setPerson} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-s`}>{t('summary')}</Label>
        <Textarea id={`${id}-s`} value={summary} onChange={(e) => setSummary(e.target.value)} rows={3} />
      </div>
      <DialogFooter>
        <Button type="submit" disabled={!title.trim() || pending}>{t(pending ? 'creating' : 'submit')}</Button>
      </DialogFooter>
    </form>
  );
}
