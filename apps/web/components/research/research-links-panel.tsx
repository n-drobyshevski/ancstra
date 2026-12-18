'use client';

import { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ExternalLink,
  Info,
  Loader2,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import {
  RESEARCH_LINKS,
  CATEGORY_LABELS,
  buildLinkUrl,
  type LinkContext,
  type ResearchLink,
  type ResearchLinkRegion,
  type ResearchLinkCategory,
} from '@ancstra/research/links';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { useClientHydratedState } from '@/hooks/use-client-hydrated-state';
import { useCustomLinks, type CustomResearchLink } from '@/lib/research/links-client';
import {
  EMPTY_USAGE,
  getLinkUsage,
  getSavedRegion,
  recordOpen,
  saveRegion,
  selectYourLinks,
  type LinkUsage,
} from '@/lib/research/link-usage';
import {
  REGION_CHIP_LABELS,
  contextSummary,
  hostOf,
  isPrefilled,
  matchesQuery,
} from '@/lib/research/link-display';
import { CustomLinkDialog, DeleteLinkDialog } from './custom-link-dialog';

interface ResearchLinksPanelProps {
  /** Person context used to prefill search URLs. Ignored when `isLiving`. */
  context?: LinkContext;
  /** Living people: home URLs only so their name never appears in a URL. */
  isLiving?: boolean;
  /** Two-column lists (hub). Defaults to true when there is no person context. */
  wide?: boolean;
}

const REGION_ORDER: ResearchLinkRegion[] = ['by-lt', 'ru-ua', 'pl', 'global', 'web'];
const ALL = 'all';

interface DisplayLink {
  key: string;
  name: string;
  notes?: string;
  region: ResearchLinkRegion;
  category: ResearchLinkCategory;
  categoryLabel: string;
  host: string;
  href: string;
  prefilled: boolean;
  custom: boolean;
  source?: CustomResearchLink;
}

function toBuiltIn(l: ResearchLink, ctx?: LinkContext): DisplayLink {
  const href = buildLinkUrl(l, ctx);
  return {
    key: `builtin:${l.id}`,
    name: l.name,
    notes: l.notes,
    region: l.region,
    category: l.category,
    categoryLabel: CATEGORY_LABELS[l.category],
    host: hostOf(l.homeUrl),
    href,
    prefilled: isPrefilled(href, l.homeUrl, !!ctx),
    custom: false,
  };
}

function toCustom(c: CustomResearchLink, ctx?: LinkContext): DisplayLink {
  const href = buildLinkUrl(c.urlTemplate, ctx);
  return {
    key: `custom:${c.id}`,
    name: c.name,
    notes: c.notes ?? undefined,
    region: c.region,
    category: c.category,
    categoryLabel: CATEGORY_LABELS[c.category],
    host: hostOf(c.urlTemplate),
    href,
    prefilled: isPrefilled(href, buildLinkUrl(c.urlTemplate), !!ctx),
    custom: true,
    source: c,
  };
}

export function ResearchLinksPanel({ context, isLiving = false, wide }: ResearchLinksPanelProps) {
  const { links: custom, canEdit, pins, setPin, isLoading, error, refresh } = useCustomLinks();
  const [editing, setEditing] = useState<CustomResearchLink | 'new' | null>(null);
  const [toDelete, setToDelete] = useState<CustomResearchLink | null>(null);
  const [usage, setUsage] = useClientHydratedState<LinkUsage>(EMPTY_USAGE, getLinkUsage);
  const [region, setRegionState] = useClientHydratedState<string>(ALL, getSavedRegion);
  const [query, setQuery] = useState('');
  const [openOverride, setOpenOverride] = useState<Partial<Record<ResearchLinkRegion, boolean>>>({});

  // Radix can't restore focus here (dialogs are mounted on demand, not via a Trigger),
  // so remember the last Add/menu button focused and return to it on close.
  const returnFocus = useRef<HTMLElement | null>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const rememberFocus = (e: React.FocusEvent<HTMLElement>) => { returnFocus.current = e.currentTarget; };
  const restoreFocus = () =>
    setTimeout(() => {
      const el = returnFocus.current;
      (el?.isConnected ? el : addRef.current)?.focus();
    }, 0);

  const effectiveCtx = isLiving ? undefined : context;
  const summary = contextSummary(effectiveCtx);
  const twoCol = wide ?? !context;

  const items = useMemo<DisplayLink[]>(
    () => [...custom.map((c) => toCustom(c, effectiveCtx)), ...RESEARCH_LINKS.map((l) => toBuiltIn(l, effectiveCtx))],
    [custom, effectiveCtx],
  );

  const yourKeys = useMemo(() => new Set(selectYourLinks(items, pins, usage)), [items, pins, usage]);
  const yourOrdered = useMemo(() => {
    const order = selectYourLinks(items, pins, usage);
    const byKey = new Map(items.map((i) => [i.key, i]));
    return order.map((k) => byKey.get(k)!).filter((i) => matchesQuery(i, query));
  }, [items, pins, usage, query]);

  const browse = items.filter(
    (i) => !yourKeys.has(i.key) && (region === ALL || i.region === region) && matchesQuery(i, query),
  );
  const grouped = REGION_ORDER.map((r) => ({ region: r, items: browse.filter((i) => i.region === r) })).filter(
    (g) => g.items.length > 0,
  );
  const narrowed = region !== ALL || query.trim() !== '';
  const nothing = yourOrdered.length === 0 && grouped.length === 0;
  const showYoursEmpty = !isLoading && yourOrdered.length === 0 && query.trim() === '';

  const setRegion = (r: string) => {
    setRegionState(r);
    saveRegion(r);
    setOpenOverride({});
  };

  const renderRow = (i: DisplayLink) => (
    <li key={i.key} className="flex min-h-10 min-w-0 items-stretch rounded-lg border border-border bg-card">
      <a
        href={i.href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => setUsage(recordOpen(i.key))}
        onAuxClick={(e) => { if (e.button === 1) setUsage(recordOpen(i.key)); }}
        title={i.notes}
        className="flex min-w-0 flex-1 items-start gap-2 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="min-w-0 truncate font-medium">{i.name}</span>
            {i.prefilled && (
              <Badge variant="outline" className="shrink-0 text-muted-foreground">Prefilled</Badge>
            )}
          </span>
          <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            {i.host && (
              <>
                <span className="truncate">{i.host}</span>
                <ExternalLink className="size-3 shrink-0" aria-hidden />
              </>
            )}
            <span className="shrink-0">
              {(i.host ? '· ' : '') + i.categoryLabel + (i.custom ? ' · custom' : '')}
            </span>
          </span>
          {i.notes && (
            <span className="line-clamp-1 text-xs text-muted-foreground">{i.notes}</span>
          )}
        </span>
        <span className="sr-only">(opens in a new tab)</span>
      </a>
      <div className="flex shrink-0 items-center justify-end self-center pr-1">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-10 shrink-0"
        aria-pressed={pins.includes(i.key)}
        aria-label={`Pin ${i.name}`}
        onClick={() => setPin(i.key, !pins.includes(i.key))}
      >
        <Star
          className={cn('size-4', pins.includes(i.key) ? 'fill-current text-foreground' : 'text-muted-foreground')}
          aria-hidden
        />
      </Button>
      {canEdit && i.source && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className="size-10 shrink-0" aria-label={`Actions for ${i.name}`} onFocus={rememberFocus}>
              <MoreVertical className="size-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setEditing(i.source!)}>
              <Pencil className="size-3.5" aria-hidden /> Edit
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => setToDelete(i.source!)}>
              <Trash2 className="size-3.5" aria-hidden /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      </div>
    </li>
  );

  const listClass = cn('grid grid-cols-1 gap-1.5', twoCol && 'lg:grid-cols-2');

  return (
    <section aria-label="Research links" className="min-w-0 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Research links</h3>
          {summary && !isLiving ? (
            <p className="break-words text-xs text-muted-foreground">
              Searching for <span className="font-medium text-foreground">{summary}</span>
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              External sites to search by hand. Links open in a new tab.
            </p>
          )}
        </div>
        {canEdit && (
          <Button ref={addRef} type="button" variant="outline" size="sm" className="shrink-0" onFocus={rememberFocus} onClick={() => setEditing('new')}>
            <Plus className="mr-1 size-3.5" aria-hidden />
            Add link
          </Button>
        )}
      </div>

      {isLiving && (
        <p className="flex items-start gap-1.5 rounded-md bg-muted/50 px-2.5 py-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          This person may be living, so links open site home pages without their name.
        </p>
      )}

      {/* Your links: pinned, custom, most opened */}
      {(yourOrdered.length > 0 || showYoursEmpty) && (
        <div>
          <h4 className="mb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">Your links</h4>
          {yourOrdered.length > 0 ? (
            <ul className={listClass}>{yourOrdered.map(renderRow)}</ul>
          ) : (
            <p className="text-xs text-muted-foreground">Pin the sites you use most and they&apos;ll stay here.</p>
          )}
        </div>
      )}

      {/* Search + region chips */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search sites, e.g. мемор, Geneteka"
            aria-label="Search research links"
            className="pl-8"
          />
        </div>
        <div role="group" aria-label="Filter by region" className="flex flex-wrap gap-1.5">
          {[ALL, ...REGION_ORDER].map((r) => (
            <Button
              key={r}
              type="button"
              size="sm"
              variant={region === r ? 'secondary' : 'outline'}
              aria-pressed={region === r}
              className="h-8 rounded-full px-3 text-xs"
              onClick={() => setRegion(r)}
            >
              {r === ALL ? 'All' : REGION_CHIP_LABELS[r as ResearchLinkRegion]}
            </Button>
          ))}
        </div>
      </div>

      {isLoading && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
          <Loader2 className="size-3 animate-spin" aria-hidden /> Loading custom links…
        </p>
      )}
      {error && (
        <p className="text-xs text-destructive" role="alert">
          Couldn&apos;t load your custom links ({error}). Built-in links are still shown.
        </p>
      )}

      {nothing ? (
        <div className="py-4 text-center text-sm text-muted-foreground">
          <p>No links match.</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => { setQuery(''); setRegion(ALL); }}>
            Clear search
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {grouped.map((g) => {
            const open = openOverride[g.region] ?? narrowed;
            return (
              <Collapsible
                key={g.region}
                open={open}
                onOpenChange={(o) => setOpenOverride((prev) => ({ ...prev, [g.region]: o }))}
              >
                <CollapsibleTrigger className="flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-2 text-left text-sm font-medium hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span>
                    {REGION_CHIP_LABELS[g.region]} <span className="text-muted-foreground">· {g.items.length}</span>
                  </span>
                  <ChevronDown className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
                </CollapsibleTrigger>
                <CollapsibleContent className="pt-1">
                  <ul className={listClass}>{g.items.map(renderRow)}</ul>
                </CollapsibleContent>
              </Collapsible>
            );
          })}
        </div>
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
