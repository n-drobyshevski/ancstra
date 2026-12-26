'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { PagePadding } from '@/components/page-padding';
import { send } from '@/components/research/shared/use-action';
import { useRouter } from '@/i18n/navigation';

const WAIT_MS = 15_000;

/** Takes a page sent by the browser button, saves it and opens the record. */
export function BookmarkletReceiver() {
  const t = useTranslations('research.records.button');
  const router = useRouter();
  const [state, setState] = useState<'waiting' | 'saving' | 'nothing' | 'failed'>('waiting');

  useEffect(() => {
    let received = false;
    // The button runs on any site, so the sender's origin says nothing. The page only becomes a saved text.
    const receive = (event: MessageEvent) => {
      if (event.data?.type !== 'ancstra-bookmarklet' || received) return;
      received = true;
      setState('saving');
      const { html, url, title } = event.data as { html?: string; url?: string; title?: string };
      send<{ id: string }>('/api/research/bookmarklet', { html, url, title })
        .then(({ id }) => router.replace(`/research/records/${id}`), () => setState('failed'));
    };
    const timer = setTimeout(() => { if (!received) setState('nothing'); }, WAIT_MS);
    window.addEventListener('message', receive);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
    };
  }, [router]);

  return (
    <PagePadding>
      <div className="mx-auto w-full max-w-3xl">
        <h1 className="text-xl font-semibold">{t('receiverTitle')}</h1>
        <p role="status" className="mt-2 text-sm">{t(`receiver.${state}`)}</p>
      </div>
    </PagePadding>
  );
}
