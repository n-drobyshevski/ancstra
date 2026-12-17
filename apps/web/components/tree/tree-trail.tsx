'use client';

import type { PersonListItem } from '@ancstra/shared';
import { useTranslations } from 'next-intl';
import { ChevronRight, Home } from 'lucide-react';
import { cn } from '@/lib/utils';

interface TreeTrailProps {
  personsById: ReadonlyMap<string, PersonListItem>;
  homePersonId: string | null;
  /** Visited people, oldest first. */
  trail: readonly string[];
  onJump: (personId: string) => void;
}

function shortName(p: PersonListItem): string {
  const initial = p.surname ? ` ${p.surname[0]}.` : '';
  return `${p.givenName || p.surname}${p.givenName ? initial : ''}`;
}

/**
 * Bottom-left breadcrumb: a home button plus the people jumped to this
 * session. Clicking a crumb returns to that person without reordering the
 * trail, so it reads like browser history.
 */
export function TreeTrail({ personsById, homePersonId, trail, onJump }: TreeTrailProps) {
  const t = useTranslations('tree.trail');
  const home = homePersonId ? personsById.get(homePersonId) : undefined;
  const crumbs = trail
    .map((id) => personsById.get(id))
    .filter((p): p is PersonListItem => !!p);

  if (!home && crumbs.length === 0) return null;

  return (
    <nav
      aria-label={t('label')}
      className="absolute bottom-3 left-3 z-[5] flex max-w-[min(60%,640px)] items-center gap-0.5 overflow-hidden rounded-md border border-border bg-card/95 px-1 py-0.5 text-xs shadow-sm"
    >
      {home && (
        <button
          type="button"
          onClick={() => onJump(home.id)}
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          title={t('goHome', { name: `${home.givenName} ${home.surname}`.trim() })}
        >
          <Home className="size-3.5" aria-hidden />
          <kbd className="font-mono text-[10px] leading-none opacity-70">H</kbd>
        </button>
      )}
      {crumbs.map((p, i) => {
        const current = i === crumbs.length - 1;
        return (
          <span key={p.id} className="flex min-w-0 items-center">
            {(i > 0 || home) && (
              <ChevronRight className="size-3 shrink-0 text-muted-foreground/60" aria-hidden />
            )}
            <button
              type="button"
              onClick={() => onJump(p.id)}
              aria-current={current ? 'location' : undefined}
              className={cn(
                'h-6 truncate rounded px-1.5 hover:bg-accent',
                current ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
              title={`${p.givenName} ${p.surname}`.trim()}
            >
              {shortName(p)}
            </button>
          </span>
        );
      })}
    </nav>
  );
}
