'use client';

import { useTranslations } from 'next-intl';
import { REST_ID, type ColorCategory, type ColorMode, type Line } from '@/lib/map/coloring';
import type { EventGroup } from '@/lib/map/pins';

/** "Births", "Father's father, Kovalyov", "Northvale people" */
export function useCategoryName() {
  const t = useTranslations('map');
  return (mode: ColorMode, { id, name }: Pick<ColorCategory, 'id' | 'name'>): string => {
    if (mode === 'events') return t(`filters.groups.${id as EventGroup}`);
    if (id === REST_ID) return t(`color.rest.${mode}`);
    if (mode !== 'branch') return name ?? '';
    if (id === 'self') return t('color.self');
    const line = t(`color.lines.${id as Line}`);
    return name ? t('color.lineNamed', { line, surname: name }) : line;
  };
}
