'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { XIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { FactsheetLinkView, FactsheetView } from '@ancstra/research';
import { textLink } from '@/components/research/shared/person-link';
import { FactsheetStatusLabel } from '@/components/research/shared/status-label';
import { send, useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { CheckNotes, type Check } from './check-notes';
import { LinkDialog } from './link-dialog';
import { linkFactsheets } from './link-request';

interface FactsheetLinksProps {
  sheet: Pick<FactsheetView, 'id' | 'title' | 'status' | 'links' | 'suggestions'>;
  checks: Check[];
  /** Factsheets this one can be linked to. */
  options: Array<{ id: string; title: string }>;
}

export function FactsheetLinks({ sheet, checks, options }: FactsheetLinksProps) {
  const t = useTranslations('factsheet.links');
  const tr = useTranslations('research');
  const { pending, run } = useAction();
  const [adding, setAdding] = useState(false);
  const open = sheet.status === 'draft' || sheet.status === 'ready';
  const known = new Set([sheet.id, ...sheet.links.map((l) => l.factsheet.id)]);

  const remove = (link: FactsheetLinkView) => run(
    () => send(`/api/research/factsheets/${sheet.id}/links`, { linkId: link.id }, 'DELETE'),
    {
      onDone: () => toast(t('removed'), {
        action: {
          label: tr('undo'),
          onClick: () => run(() => linkFactsheets(sheet.id, link.factsheet.id, link.as, link)),
        },
      }),
    },
  );

  return (
    <section aria-labelledby="links" className="space-y-2">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h2 id="links" className="text-lg font-medium">{t('title')}</h2>
        {open && <Button variant="outline" onClick={() => setAdding(true)}>{t('add')}</Button>}
      </div>
      {sheet.links.length === 0
        ? <p className="text-sm text-muted-foreground">{t('none')}</p>
        : (
          <ul className="divide-y divide-border border-y border-border">
            {sheet.links.map((link) => (
              <li key={link.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <div className="min-w-0 gap-4 sm:grid sm:grid-cols-[9rem_minmax(0,1fr)]">
                  <span className="text-muted-foreground">{tr(`linkedAs.${link.as}`)}</span>
                  <div className="min-w-0">
                    <Link href={`/research/factsheets?fs=${link.factsheet.id}`} className={`${textLink} wrap-break-word`}>{link.factsheet.title}</Link>{' '}
                    {link.factsheet.status !== 'draft' && <FactsheetStatusLabel status={link.factsheet.status} />}
                    <CheckNotes checks={checks.filter((c) => c.linkId === link.id)} className="text-xs" />
                  </div>
                </div>
                {open && (
                  <Button variant="ghost" size="icon" disabled={pending} aria-label={t('remove', { title: link.factsheet.title })} onClick={() => remove(link)}>
                    <XIcon aria-hidden />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      {sheet.suggestions.length > 0 && (
        <div className="pt-2">
          <h3 className="text-sm font-medium">{t('suggested')}</h3>
          <ul>
            {sheet.suggestions.map((s) => (
              <li key={`${s.factsheet.id}:${s.as}`} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                <span className="min-w-0 wrap-break-word">
                  {t.rich('suggestion', {
                    role: tr(`linkedAs.${s.as}`),
                    value: s.value,
                    sheet: () => <Link href={`/research/factsheets?fs=${s.factsheet.id}`} className={textLink}>{s.factsheet.title}</Link>,
                  })}
                </span>
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() => run(() => linkFactsheets(sheet.id, s.factsheet.id, s.as, { sourceFactId: s.factId }), { onDone: () => toast.success(t('linked')) })}
                >
                  {t('accept')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <LinkDialog sheet={sheet} options={options.filter((o) => !known.has(o.id))} open={adding} onOpenChange={setAdding} />
    </section>
  );
}
