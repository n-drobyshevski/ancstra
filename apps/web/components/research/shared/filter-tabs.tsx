import type { ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

export interface FilterTab {
  key: string;
  label: ReactNode;
  count?: number;
  href: string;
  current: boolean;
}

/** One-of-many filter kept in the URL, so a filtered page can be linked and reloaded. */
export function FilterTabs({ label, tabs }: { label: string; tabs: FilterTab[] }) {
  return (
    <nav aria-label={label} className="border-b border-border">
      {/* Scrolls sideways on a narrow screen instead of wrapping. */}
      <ul className="-mb-px flex gap-5 overflow-x-auto [scrollbar-width:none]">
        {tabs.map((tab) => (
          <li key={tab.key} className="shrink-0">
            <Link
              href={tab.href}
              scroll={false}
              aria-current={tab.current ? 'page' : undefined}
              className={cn(
                'flex min-h-11 items-center gap-1.5 border-b-2 text-sm outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:min-h-9',
                tab.current ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
              {tab.count !== undefined && <span className="tabular-nums text-muted-foreground">{tab.count}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
