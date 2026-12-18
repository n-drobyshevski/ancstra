'use client';

import { useTranslations } from 'next-intl';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
} from '@/components/ui/drawer';
import { PersonPreviewContent } from './person-preview-content';

interface PersonPreviewPanelProps {
  personId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function PersonPreviewPanel({
  personId,
  open,
  onOpenChange,
}: PersonPreviewPanelProps) {
  const isMobile = useIsMobile();
  const t = useTranslations('persons.preview');

  if (!personId) return null;

  const handleClose = () => onOpenChange(false);

  if (isMobile) {
    return (
      <Drawer
        open={open}
        onOpenChange={onOpenChange}
        snapPoints={[0.4, 0.85]}
        modal={false}
        shouldScaleBackground={false}
      >
        <DrawerContent>
          {/* The name heads the content, so the title is for screen readers. */}
          <DrawerHeader className="sr-only">
            <DrawerTitle>{t('title')}</DrawerTitle>
            <DrawerDescription>{t('description')}</DrawerDescription>
          </DrawerHeader>
          <PersonPreviewContent personId={personId} onNavigate={handleClose} />
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="sm:max-w-md overflow-y-auto p-0">
        <SheetHeader className="sr-only">
          <SheetTitle>{t('title')}</SheetTitle>
          <SheetDescription>{t('description')}</SheetDescription>
        </SheetHeader>
        <PersonPreviewContent personId={personId} onNavigate={handleClose} />
      </SheetContent>
    </Sheet>
  );
}
