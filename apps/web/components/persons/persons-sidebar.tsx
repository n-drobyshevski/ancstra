'use client';

import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { FacetSex } from './facets/facet-sex';
import { FacetLiving } from './facets/facet-living';
import { FacetValidation } from './facets/facet-validation';
import { FacetYearRange } from './facets/facet-year-range';
import { FacetPlace } from './facets/facet-place';
import { FacetCitations } from './facets/facet-citations';
import { FacetCompleteness } from './facets/facet-completeness';
import { FacetHasProposals } from './facets/facet-has-proposals';
import { usePersonsFilters } from './use-persons-filters';
import { countActiveFilters } from '@/lib/persons/active-filter-count';
import type { TreeYearBounds } from '@/lib/persons/year-bounds';

const FALLBACK_BOUNDS = { minYear: 1700, maxYear: new Date().getFullYear() };

interface PersonsSidebarProps {
  yearBounds: TreeYearBounds;
}

export function PersonsSidebar({ yearBounds }: PersonsSidebarProps) {
  const t = useTranslations('persons.sidebar');
  const tFacets = useTranslations('persons.sidebar.facetLabels');
  const { filters, setFilters } = usePersonsFilters();
  // Search lives in the toolbar now, so it isn't one of the sidebar's filters.
  const activeCount = countActiveFilters(filters) - (filters.q.trim() ? 1 : 0);

  const visualBounds = {
    minYear: yearBounds.minYear ?? FALLBACK_BOUNDS.minYear,
    maxYear: yearBounds.maxYear ?? FALLBACK_BOUNDS.maxYear,
  };

  const clearAll = () => {
    void setFilters({
      sex: [], living: [], validation: [],
      bornFrom: null, bornTo: null, diedFrom: null, diedTo: null,
      place: '', placeScope: 'birth',
      citations: 'any', hasProposals: false, complGte: null,
      page: 1,
    });
  };

  return (
    <aside aria-label={t('ariaLabel')} className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3 py-2 border-b">
        <span className="text-sm font-medium">
          {t('filtersLabel')} {activeCount > 0 && <span className="text-muted-foreground">· {activeCount}</span>}
        </span>
        {activeCount > 0 && (
          <Button variant="ghost" size="sm" onClick={clearAll} className="h-7 text-xs">
            <X className="mr-1 h-3 w-3" aria-hidden /> {t('clearAll')}
          </Button>
        )}
      </div>
      <ScrollArea className="flex-1">
        <FacetSex />
        <FacetLiving />
        <FacetValidation />
        <FacetYearRange label={tFacets('born')} fromKey="bornFrom" toKey="bornTo" visualBounds={visualBounds} />
        <FacetYearRange label={tFacets('died')} fromKey="diedFrom" toKey="diedTo" visualBounds={visualBounds} />
        <FacetPlace />
        <FacetCitations />
        <FacetCompleteness />
        <FacetHasProposals />
      </ScrollArea>
    </aside>
  );
}
