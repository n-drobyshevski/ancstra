'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { useExperimentalFeatures } from '@/hooks/use-experimental-features';
import { useViewport } from '@/hooks/use-viewport';
import { usePathname, useRouter } from '@/i18n/navigation';
import { AiSlidePanel } from './ai-slide-panel';
import { MobileAiSheet } from './mobile-ai-sheet';

/** The assistant beside the search, for families that turned it on in Settings. */
export function ResearchChat({ personId, query }: { personId?: string; query?: string }) {
  const { isEnabled } = useExperimentalFeatures();
  return isEnabled('researchChat') ? <Chat personId={personId} query={query} /> : null;
}

function Chat({ personId, query }: { personId?: string; query?: string }) {
  const t = useTranslations('research.chat');
  const { isDesktop } = useViewport();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // `askAi` opens the panel; with a value, it is also the first question.
  const asked = params.get('askAi');
  const [prompt, setPrompt] = useState(asked || null);
  const [open, setOpen] = useState(asked !== null);

  useEffect(() => {
    if (asked === null) return;
    const rest = new URLSearchParams(window.location.search);
    rest.delete('askAi');
    router.replace(rest.size > 0 ? `${pathname}?${rest}` : pathname, { scroll: false });
  }, [asked, pathname, router]);

  const chat = {
    focusPersonId: personId,
    initialPrompt: prompt,
    onPromptConsumed: () => setPrompt(null),
    searchQuery: query,
  };
  return (
    <>
      <Button variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>{t('open')}</Button>
      {isDesktop
        ? <AiSlidePanel open={open} onClose={() => setOpen(false)} {...chat} />
        : <MobileAiSheet open={open} onOpenChange={setOpen} {...chat} />}
    </>
  );
}
