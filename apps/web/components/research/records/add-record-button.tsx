'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { send, useAction } from '@/components/research/shared/use-action';
import { PersonPicker, type PickedPerson } from '@/components/research/threads/person-picker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useRouter } from '@/i18n/navigation';

/** Save a record found elsewhere: its address, its words, or both. */
export function AddRecordButton({ person }: { person?: PickedPerson | null }) {
  const t = useTranslations('research.records.add');
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline">{t('open')}</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('open')}</DialogTitle></DialogHeader>
        <AddRecordForm person={person ?? null} />
      </DialogContent>
    </Dialog>
  );
}

/** An address as people paste it, "forum.vgd.ru/123" included; null when it is not one. */
function webAddress(typed: string): string | null {
  const text = typed.trim();
  const url = URL.parse(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  return url && url.hostname.includes('.') && !/\s/.test(text) ? url.href : null;
}

function AddRecordForm({ person: initial }: { person: PickedPerson | null }) {
  const t = useTranslations('research.records.add');
  const id = useId();
  const router = useRouter();
  const { pending, run } = useAction();
  const [link, setLink] = useState('');
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [person, setPerson] = useState(initial);
  const [linkWrong, setLinkWrong] = useState(false);

  const save = () => {
    const url = link.trim() ? webAddress(link) : undefined;
    if (url === null) return setLinkWrong(true);
    run(async () => {
      const saved = await send<{ id: string }>('/api/research/items', {
        url, text: text.trim() || undefined, title: title.trim() || undefined, personId: person?.id,
      });
      router.push(`/research/records/${saved.id}`);
    }, { refresh: false });
  };

  return (
    <form className="grid gap-4" noValidate onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-u`}>{t('link')}</Label>
        <Input
          id={`${id}-u`} type="url" inputMode="url" value={link} autoFocus placeholder="https://"
          aria-invalid={linkWrong} aria-describedby={linkWrong ? `${id}-ue` : undefined}
          onChange={(e) => { setLink(e.target.value); setLinkWrong(false); }}
        />
        {linkWrong && <p id={`${id}-ue`} role="alert" className="text-sm text-destructive">{t('linkWrong')}</p>}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-t`}>{t('text')}</Label>
        <Textarea id={`${id}-t`} value={text} onChange={(e) => setText(e.target.value)} rows={7} maxLength={100_000} aria-describedby={`${id}-th`} className="max-h-72" />
        <p id={`${id}-th`} className="text-sm text-muted-foreground">{t('textHelp')}</p>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-n`}>{t('title')}</Label>
        <Input id={`${id}-n`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={500} />
      </div>
      <div className="grid gap-1.5">
        <p className="text-sm font-medium">{t('person')}</p>
        <PersonPicker value={person} onChange={setPerson} />
      </div>
      <DialogFooter>
        <Button type="submit" disabled={pending || (!link.trim() && !text.trim())}>{t(pending ? 'saving' : 'save')}</Button>
      </DialogFooter>
    </form>
  );
}
