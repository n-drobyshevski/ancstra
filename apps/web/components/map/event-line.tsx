'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatGenealogicalDate } from '@ancstra/shared/date-display';
import type { MapEvent } from '@/lib/map/map-data';

/** "Birth, 12 March 1890" */
export function useEventLine() {
  const t = useTranslations('map.panel');
  const tTypes = useTranslations('tree.detail.timeline.types');
  const locale = useLocale();
  return (event: MapEvent) => {
    // Imported trees can hold types the app has no name for.
    const type = tTypes.has(event.type as 'birth') ? tTypes(event.type as 'birth') : tTypes('other');
    return `${type}, ${formatGenealogicalDate(event.date, locale) || t('noDate')}`;
  };
}
