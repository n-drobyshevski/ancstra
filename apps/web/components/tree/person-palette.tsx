'use client';

import { Button } from '@/components/ui/button';
import { Users, X, Layers } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { FactsheetStatusLabel } from '@/components/research/shared/status-label';
import { useFactsheets } from '@/lib/research/factsheet-client';

interface PersonPaletteProps {
  onClose: () => void;
}

export function PersonPalette({ onClose }: PersonPaletteProps) {
  const t = useTranslations('tree.palette');
  const { factsheets } = useFactsheets(''); // empty personId gets all factsheets

  // Open factsheets about one person. A `family_unit` asks about two people already on the tree.
  const draggableSheets = factsheets.filter(
    (fs) => fs.entityType === 'person' && (fs.status === 'draft' || fs.status === 'ready'),
  );

  function onDragStartPerson(event: React.DragEvent) {
    event.dataTransfer.setData('application/ancstra', 'new-person');
    event.dataTransfer.effectAllowed = 'move';
  }

  function onDragStartFactsheet(event: React.DragEvent, factsheetId: string) {
    event.dataTransfer.setData('application/ancstra', `factsheet:${factsheetId}`);
    event.dataTransfer.effectAllowed = 'move';
  }

  return (
    <div className="w-[250px] shrink-0 border-r border-border bg-card flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 pt-4 pb-2">
        <h3 className="text-sm font-medium">{t('title')}</h3>
        <Button variant="ghost" size="icon" className="size-7" onClick={onClose} aria-label={t('closeAriaLabel')}>
          <X className="size-4" />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-4">
        {/* New Person drag item */}
        <div
          className="flex items-center gap-3 rounded-lg border-2 border-dashed border-primary/30 bg-primary/5 p-3 cursor-grab active:cursor-grabbing"
          draggable
          onDragStart={onDragStartPerson}
        >
          <Users className="size-5 text-primary" />
          <div>
            <div className="text-sm font-medium">{t('newPerson')}</div>
            <div className="text-xs text-muted-foreground">{t('dragHint')}</div>
          </div>
        </div>

        {/* Factsheets section */}
        <div>
          <div className="flex items-center gap-1.5 mb-2">
            <Layers className="size-3.5 text-muted-foreground" />
            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
              {t('factsheetsHeading')}
            </h4>
          </div>

          {draggableSheets.length === 0 ? (
            <p className="py-2 text-xs text-muted-foreground">
              {t('noFactsheets')}
            </p>
          ) : (
            <div className="space-y-1.5">
              {draggableSheets.map((fs) => {
                return (
                  <div
                    key={fs.id}
                    className="flex items-center gap-2 rounded-lg border border-dashed border-border bg-muted/30 p-2.5 cursor-grab active:cursor-grabbing hover:bg-accent/5 transition-colors"
                    draggable
                    onDragStart={(e) => onDragStartFactsheet(e, fs.id)}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium truncate">{fs.title}</p>
                    </div>
                    {fs.status === 'ready' && <FactsheetStatusLabel status="ready" />}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
