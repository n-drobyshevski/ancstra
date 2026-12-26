import { useTranslations } from 'next-intl';
import type { FactsheetDraftItem } from '@ancstra/research';
import { textLink } from '@/components/research/shared/person-link';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { Origin, Question, type RowContext } from './inbox-parts';

export function InboxFactsheet({ item, context }: { item: FactsheetDraftItem; context: RowContext }) {
  const t = useTranslations('inbox.factsheet');
  return (
    <>
      <Question>
        <Link href={`/research/factsheets?fs=${item.entityId}`} className={cn(textLink, 'wrap-break-word')}>{item.title}</Link>
      </Question>
      <p className="mt-1.5 text-sm">
        {item.conflictCount > 0
          ? t('conflicts', { count: item.conflictCount })
          : t(item.factsheetStatus)}
        {', '}
        {t('facts', { count: item.factCount })}
      </p>
      <Origin context={context} />
    </>
  );
}
