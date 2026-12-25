'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Search, X } from 'lucide-react';
import { useTreeTableFilters, useTreeFilterUpdate } from './use-tree-table-filters';

/**
 * Phone list view: a search field that filters the list as you type (the
 * tree and fan instead jump to one person). Same look as the jump search
 * so the bar doesn't change shape between views.
 */
export function TreeListSearch() {
  const t = useTranslations('tree.toolbar.jump');
  const { filters } = useTreeTableFilters();
  const update = useTreeFilterUpdate();
  const [value, setValue] = useState(filters.q);
  const timer = useRef(0);

  // Follow outside changes (clearing the filter chip, back button).
  const [seen, setSeen] = useState(filters.q);
  if (filters.q !== seen) {
    setSeen(filters.q);
    setValue(filters.q);
  }

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const commit = (next: string, delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => update({ q: next.trim() }), delay);
  };

  return (
    <div className="relative min-w-0 flex-1">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        value={value}
        onChange={(e) => { setValue(e.target.value); commit(e.target.value, 250); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { commit(value, 0); (e.target as HTMLInputElement).blur(); } }}
        placeholder={t('trigger')}
        aria-label={t('trigger')}
        // 16px text: iOS Safari zooms the page into smaller inputs on focus.
        className="h-9 w-full rounded-full border bg-muted/40 pl-9 pr-9 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => { setValue(''); commit('', 0); }}
          className="absolute right-0 top-1/2 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground"
          aria-label={t('clear')}
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}
