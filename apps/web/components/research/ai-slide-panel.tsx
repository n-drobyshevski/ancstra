'use client';

import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ChatPanel, type ChatPanelProps } from './chat-panel';

/** The chat on a wide screen: beside the page, which stays usable. */
export function AiSlidePanel({ open, onClose, ...chat }: { open: boolean; onClose: () => void } & ChatPanelProps) {
  const t = useTranslations('research.chat');
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <aside aria-label={t('title')} className="fixed inset-y-0 right-0 z-40 flex w-88 flex-col border-l border-border bg-background shadow-lg">
      <div className="flex items-center justify-between border-b border-border py-2 pr-2 pl-4">
        <h2 className="text-sm font-semibold">{t('title')}</h2>
        <Button variant="ghost" size="icon" aria-label={t('close')} onClick={onClose}><XIcon aria-hidden /></Button>
      </div>
      <div className="min-h-0 flex-1"><ChatPanel {...chat} /></div>
    </aside>
  );
}
