'use client';

import { useMemo, useRef, useState } from 'react';
import { ExternalLink, Loader2, Info, Plus, MoreVertical, Pencil, Trash2 } from 'lucide-react';
import {
  RESEARCH_LINKS,
  REGION_LABELS,
  CATEGORY_LABELS,
  buildLinkUrl,
  type LinkContext,
  type ResearchLink,
  type ResearchLinkRegion,
  type ResearchLinkCategory,
} from '@ancstra/research/links';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useCustomLinks, type CustomResearchLink } from '@/lib/research/links-client';
import { CustomLinkDialog, DeleteLinkDialog } from './custom-link-dialog';

interface ResearchLinksPanelProps {
  /** Person context used to prefill search URLs. Ignored when `isLiving`. */
  context?: LinkContext;
  /** Living people: home URLs only so their name never appears in a URL. */
  isLiving?: boolean;
}

const REGION_ORDER: ResearchLinkRegion[] = ['by-lt', 'ru-ua', 'pl', 'global', 'web'];
const ALL = 'all';

interface DisplayLink {
  key: string;
  name: string;
  notes?: string;
  region: ResearchLinkRegion;
  category: ResearchLinkCategory;
  href: string;
  custom: boolean;
  source?: CustomResearchLink;
}

function toBuiltIn(l: ResearchLink, ctx?: LinkContext): DisplayLink {
  return {
    key: `builtin:${l.id}`,
    name: l.name,
    notes: l.notes,
    region: l.region,
    category: l.category,
    href: buildLinkUrl(l, ctx),
    custom: false,
  };
}

export function ResearchLinksPanel({ context, isLiving = false }: ResearchLinksPanelProps) {
  const { links: custom, canEdit, isLoading, error, refresh } = useCustomLinks();
  const [editing, setEditing] = useState<CustomResearchLink | 'new' | null>(null);
  const [toDelete, setToDelete] = useState<CustomResearchLink | null>(null);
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
  const [region, setRegion] = useState<string>(ALL);
  const [category, setCategory] = useState<string>(ALL);

  const effectiveCtx = isLiving ? undefined : context;

  const items = useMemo<DisplayLink[]>(() => {
    const builtIn = RESEARCH_LINKS.map((l) => toBuiltIn(l, effectiveCtx));
    const own: DisplayLink[] = custom.map((c) => ({
      key: `custom:${c.id}`,
      name: c.name,
      notes: c.notes ?? undefined,
      region: c.region,
      category: c.category,
      href: buildLinkUrl(c.urlTemplate, effectiveCtx),
      custom: true,
      source: c,
    }));
    return [...own, ...builtIn];
  }, [custom, effectiveCtx]);

  const filtered = items.filter(
    (i) => (region === ALL || i.region === region) && (category === ALL || i.category === category),
  );

  const grouped = REGION_ORDER.map((r) => ({
    region: r,
    items: filtered.filter((i) => i.region === r),
  })).filter((g) => g.items.length > 0);

  return (
    <section aria-label="Research links" className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Research links</h3>
          <p className="text-xs text-muted-foreground">
            External sites to search by hand. Links open in a new tab.
          </p>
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

      <div className="flex flex-col gap-2 sm:flex-row">
        <Select value={region} onValueChange={setRegion}>
          <SelectTrigger className="w-full sm:w-48" aria-label="Filter by region">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All regions</SelectItem>
            {REGION_ORDER.map((r) => (
              <SelectItem key={r} value={r}>{REGION_LABELS[r]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="w-full sm:w-48" aria-label="Filter by category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All categories</SelectItem>
            {(Object.keys(CATEGORY_LABELS) as ResearchLinkCategory[]).map((c) => (
              <SelectItem key={c} value={c}>{CATEGORY_LABELS[c]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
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

      {grouped.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">
          No links match these filters.
        </p>
      ) : (
        <div className="space-y-4">
          {grouped.map((g) => (
            <div key={g.region}>
              <h4 className="mb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                {REGION_LABELS[g.region]}
              </h4>
              <ul className="divide-y divide-border rounded-lg border border-border">
                {g.items.map((i) => (
                  <li key={i.key} className="flex items-stretch">
                    <a
                      href={i.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex min-w-0 flex-1 items-start gap-2 px-3 py-2 text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2">
                          <span className="font-medium">{i.name}</span>
                          <span className="text-xs text-muted-foreground">
                            {CATEGORY_LABELS[i.category]}{i.custom ? ' · custom' : ''}
                          </span>
                        </span>
                        {i.notes && (
                          <span className="line-clamp-2 block text-xs text-muted-foreground">
                            {i.notes}
                          </span>
                        )}
                      </span>
                      <ExternalLink className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="sr-only">(opens in a new tab)</span>
                    </a>
                    {canEdit && i.source && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button type="button" variant="ghost" size="icon" className="mr-1 size-8 self-center" aria-label={`Actions for ${i.name}`} onFocus={rememberFocus}>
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
                  </li>
                ))}
              </ul>
            </div>
          ))}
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
