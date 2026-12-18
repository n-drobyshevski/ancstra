'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCustomLinks, type CustomResearchLink } from '@/lib/research/links-client';
import { CustomLinkDialog, DeleteLinkDialog } from '@/components/research/custom-link-dialog';

export function CustomLinksSection() {
  const t = useTranslations('settings.sources.customLinks');
  const { links, canEdit, isLoading, error, refresh } = useCustomLinks();
  const [editing, setEditing] = useState<CustomResearchLink | 'new' | null>(null);
  const [toDelete, setToDelete] = useState<CustomResearchLink | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const rememberFocus = (e: React.FocusEvent<HTMLElement>) => { returnFocus.current = e.currentTarget; };
  const restoreFocus = () =>
    setTimeout(() => {
      const el = returnFocus.current;
      (el?.isConnected ? el : addRef.current)?.focus();
    }, 0);

  return (
    <section className="space-y-3" aria-labelledby="custom-links-heading">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 id="custom-links-heading" className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
            {t('heading')}
          </h3>
          <p className="text-sm text-muted-foreground">{t('tagline')}</p>
        </div>
        {canEdit && (
          <Button ref={addRef} size="sm" onFocus={rememberFocus} onClick={() => setEditing('new')} className="shrink-0">
            <Plus className="mr-1 size-3.5" />
            {t('add')}
          </Button>
        )}
      </div>

      {isLoading && (
        <div className="flex justify-center py-6" role="status">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      )}

      {error && (
        <div className="flex items-center gap-3" role="alert">
          <p className="text-sm text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" size="sm" onClick={refresh}>
            <RefreshCw className="mr-1.5 size-3.5" />
          </Button>
        </div>
      )}

      {!isLoading && !error && links.length === 0 && (
        <p className="rounded-lg border border-dashed border-border py-6 text-center text-sm text-muted-foreground">
          {t('empty')}
        </p>
      )}

      {!canEdit && !isLoading && !error && (
        <p className="text-xs text-muted-foreground">{t('readOnly')}</p>
      )}

      {links.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {links.map((l) => (
            <li key={l.id} className="flex items-start gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{l.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {t(`regions.${l.region}`)} · {t(`categoriesList.${l.category}`)}
                </p>
                <p className="truncate font-mono text-xs text-muted-foreground">{l.urlTemplate}</p>
              </div>
              {canEdit && (
                <div className="flex shrink-0 gap-1">
                  <Button variant="ghost" size="icon" className="size-8" onFocus={rememberFocus} onClick={() => setEditing(l)} aria-label={`${t('edit')}: ${l.name}`}>
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="size-8 text-destructive hover:text-destructive" onFocus={rememberFocus} onClick={() => setToDelete(l)} aria-label={`${t('delete')}: ${l.name}`}>
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {editing !== null && (
        <CustomLinkDialog
          key={editing === 'new' ? 'new' : editing.id}
          link={editing === 'new' ? null : editing}
          onClose={() => { setEditing(null); restoreFocus(); }}
          onSaved={async () => {
            setEditing(null);
            await refresh();
            restoreFocus();
          }}
        />
      )}

      <DeleteLinkDialog link={toDelete} onClose={() => { setToDelete(null); restoreFocus(); }} onDeleted={refresh} />
    </section>
  );
}
