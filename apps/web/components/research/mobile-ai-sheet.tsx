'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { XIcon } from 'lucide-react';
import { Drawer as DrawerPrimitive } from 'vaul';
import { Button } from '@/components/ui/button';
import { ChatPanel, type ChatPanelProps } from './chat-panel';

const SNAP_POINTS = ['50%', 1];

/** The chat on a phone: half the screen, or all of it when pulled up. */
export function MobileAiSheet({ open, onOpenChange, ...chat }: { open: boolean; onOpenChange: (open: boolean) => void } & ChatPanelProps) {
  const t = useTranslations('research.chat');
  const [snap, setSnap] = useState<number | string | null>(SNAP_POINTS[0]!);

  return (
    <DrawerPrimitive.Root
      open={open} onOpenChange={onOpenChange} snapPoints={SNAP_POINTS}
      activeSnapPoint={snap} setActiveSnapPoint={setSnap} fadeFromIndex={0} modal
    >
      <DrawerPrimitive.Portal>
        <DrawerPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <DrawerPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-50 flex h-full max-h-[97%] flex-col rounded-t-xl border-t border-border bg-background"
        >
          <div className="mx-auto mt-3 h-1 w-12 shrink-0 rounded-full bg-muted" />
          <div className="flex items-center justify-between py-1 pr-2 pl-4">
            <DrawerPrimitive.Title className="text-sm font-semibold">{t('title')}</DrawerPrimitive.Title>
            <DrawerPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label={t('close')}><XIcon aria-hidden /></Button>
            </DrawerPrimitive.Close>
          </div>
          <div className="min-h-0 flex-1"><ChatPanel {...chat} /></div>
        </DrawerPrimitive.Content>
      </DrawerPrimitive.Portal>
    </DrawerPrimitive.Root>
  );
}
