'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  Heart,
  Users,
  Baby,
  Link2,
  Search,
  UserPlus,
  Loader2,
  CalendarDays,
} from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import type { PersonListItem } from '@ancstra/shared';
import { formatGenealogicalDate } from '@ancstra/shared/date-display';

import { personDetailCache } from '@/lib/tree/person-detail-cache';
import {
  linkParentChild,
  linkPartners,
  offerLoneChildren,
  type LoneChildren,
} from '@/lib/persons/link-relatives';
import { useIsMobile } from '@/hooks/use-mobile';
import { ParentSiblingsField, useParentSiblings } from '@/components/parent-siblings-field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ownWriteHeaders } from '@/lib/live/tab';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
} from '@/components/ui/drawer';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { PortraitOverInitials } from '@/components/photos/person-portrait';

export type RelationType = 'spouse' | 'father' | 'mother' | 'child' | 'sibling';

interface PersonLinkDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  personId: string;
  personName: string;
  /** Kept for callers; the server decides parent slots now. */
  personSex: 'M' | 'F' | 'U';
  relationType: RelationType;
  /** The family of `personId` that gets the new parent, when it is known. */
  familyId?: string;
  onLinked?: (linkedPersonId: string) => void;
  /** Optional toast action shown on success — e.g. "Switch to person" on the tree view. */
  successAction?: { label: string; onClick: (linkedPersonId: string) => void };
}

// Titles and labels are in messages: persons.relatives and
// persons.detail.record.relation.
const RELATION_CONFIG: Record<RelationType, { icon: typeof Heart; sexFilter?: 'M' | 'F' }> = {
  spouse: { icon: Heart },
  father: { icon: Users, sexFilter: 'M' },
  mother: { icon: Users, sexFilter: 'F' },
  child: { icon: Baby },
  sibling: { icon: Users },
};

function getInitials(givenName: string, surname: string): string {
  const first = givenName.charAt(0).toUpperCase();
  const last = surname.charAt(0).toUpperCase();
  return `${first}${last}`.trim() || '?';
}

export function PersonLinkDialog({
  open,
  onOpenChange,
  personId,
  personName,
  relationType,
  familyId,
  onLinked,
  successAction,
}: PersonLinkDialogProps) {
  const isMobile = useIsMobile();
  const t = useTranslations('persons.relatives');
  const router = useRouter();
  const tRelation = useTranslations('persons.detail.record.relation');
  const tSex = useTranslations('persons.detail.record.sexValues');
  const tDetail = useTranslations('persons.detail');
  const locale = useLocale();
  const lifespan = (p: PersonListItem) =>
    [
      p.birthDate && tDetail('born', { date: formatGenealogicalDate(p.birthDate, locale) }),
      p.deathDate && tDetail('died', { date: formatGenealogicalDate(p.deathDate, locale) }),
    ].filter(Boolean).join(' – ');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PersonListItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [linking, setLinking] = useState(false);
  const [selected, setSelected] = useState<PersonListItem | null>(null);

  const config = RELATION_CONFIG[relationType];
  const parentSiblings = useParentSiblings(open && config.sexFilter ? personId : null, familyId);
  // The chosen parent may be in the list, e.g. as a wrongly recorded sibling.
  const siblings = parentSiblings.siblings.filter((s) => s.id !== selected?.id);
  const siblingIds = parentSiblings.checkedIds.filter((id) => id !== selected?.id);

  // Reset when dialog closes
  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults([]);
      setSelected(null);
    }
  }, [open]);

  // Debounced search
  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const params = new URLSearchParams({
          q: query,
          size: '20',
        });
        const res = await fetch(`/api/persons?${params}`);
        if (res.ok) {
          const data = await res.json();
          let filtered = data.items.filter(
            (p: PersonListItem) => p.id !== personId,
          );
          // Client-side sex filter for father/mother
          if (config.sexFilter) {
            filtered = filtered.filter(
              (p: PersonListItem) => p.sex === config.sexFilter || p.sex === 'U',
            );
          }
          setResults(filtered.slice(0, 8));
        }
      } finally {
        setSearching(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [query, personId, config.sexFilter]);

  const handleLink = useCallback(async () => {
    if (!selected) return;
    setLinking(true);
    try {
      let loneChildren: LoneChildren[] = [];
      if (relationType === 'spouse') {
        const res = await linkPartners(personId, selected.id);
        if (!res.ok) {
          toast.error(t('linkFailed'));
          return;
        }
        loneChildren = res.loneChildren;
      } else if (relationType === 'father' || relationType === 'mother' || relationType === 'child') {
        const res = relationType === 'child'
          ? await linkParentChild(personId, selected.id)
          : await linkParentChild(selected.id, personId, { siblingIds, familyId });
        if (!res.ok) {
          toast.error(res.tooManyParents ? t('tooManyParents') : t('linkFailed'));
          return;
        }
      } else if (relationType === 'sibling') {
        const res = await fetch(`/api/persons/${personId}/siblings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
          body: JSON.stringify({ siblingId: selected.id }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          toast.error(data.error || t('linkFailed'));
          return;
        }
      }

      const linkedId = selected.id;
      siblingIds.forEach((id) => personDetailCache.invalidate(id));
      const linkedName = `${selected.givenName} ${selected.surname}`.trim();
      toast.success(
        t('linked', { name: linkedName, relation: relationType }),
        successAction
          ? { action: { label: successAction.label, onClick: () => successAction.onClick(linkedId) } }
          : undefined,
      );
      offerLoneChildren(
        loneChildren,
        (id) => (id === personId ? personName : linkedName),
        {
          question: (v) => t('loneChildren', v),
          action: t('loneChildrenAction'),
          done: (v) => t('loneChildrenDone', v),
          failed: t('loneChildrenFailed'),
        },
        (childIds) => {
          for (const id of [personId, linkedId, ...childIds]) personDetailCache.invalidate(id);
          router.refresh();
        },
      );
      onOpenChange(false);
      onLinked?.(linkedId);
    } catch {
      toast.error(t('networkError'));
    } finally {
      setLinking(false);
    }
  }, [selected, relationType, personId, personName, familyId, siblingIds, onOpenChange, onLinked, successAction, router, t]);

  const newPersonHref = `/persons/new?relation=${relationType}&of=${personId}`;

  const content = (
    <div className="flex flex-col">
      {/* Confirmation view */}
      {selected ? (
        <div className="p-4 space-y-4">
          <div className="rounded-lg border bg-muted/30 p-4 space-y-3">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t('confirm')}
            </p>

            {/* Visual relationship preview — vertical stack */}
            <div className="flex flex-col gap-2">
              {/* Current person */}
              <div className="flex items-center gap-2.5 rounded-lg border bg-background p-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-medium text-primary">
                  {personName.split(' ').map(n => n[0]).join('').slice(0, 2)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{personName}</p>
                  <p className="text-[10px] text-muted-foreground">{t('thisPerson')}</p>
                </div>
              </div>

              {/* Vertical connector with relation label */}
              <div className="flex items-center gap-2 pl-6">
                <div className="h-px flex-1 bg-border" />
                <span className="text-[10px] font-medium text-primary shrink-0 px-1">
                  {tRelation(relationType)}
                </span>
                <div className="h-px flex-1 bg-border" />
              </div>

              {/* Selected person */}
              <div className="flex items-center gap-2.5 rounded-lg border border-primary/30 bg-primary/[0.04] p-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-medium text-primary">
                  {getInitials(selected.givenName, selected.surname)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {selected.givenName} {selected.surname}
                  </p>
                  {(selected.birthDate || selected.deathDate) && (
                    <p className="text-[10px] text-muted-foreground tabular-nums">
                      {lifespan(selected)}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          <ParentSiblingsField {...parentSiblings} siblings={siblings} personName={personName} />

          {/* Actions */}
          <div className="flex gap-2 justify-end">
            <Button
              variant="outline"
              size="sm"
              className="h-11 flex-1 md:h-8 md:flex-none"
              onClick={() => setSelected(null)}
              disabled={linking}
            >
              {t('back')}
            </Button>
            <Button
              size="sm"
              className="h-11 flex-1 md:h-8 md:flex-none"
              onClick={handleLink}
              disabled={linking || !parentSiblings.ready}
            >
              {linking ? (
                <>
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden />
                  {t('linking')}
                </>
              ) : (
                <>
                  <Link2 className="mr-1.5 size-3.5" aria-hidden />
                  {t('link')}
                </>
              )}
            </Button>
          </div>
        </div>
      ) : (
        /* Search view */
        <Command shouldFilter={false} className="rounded-xl!">
          <CommandInput
            placeholder={
              config.sexFilter === 'M' ? t('searchMen')
              : config.sexFilter === 'F' ? t('searchWomen')
              : t('searchPlaceholder')
            }
            value={query}
            onValueChange={setQuery}
          />
          <CommandList className="max-h-none md:max-h-72">
            {/* Loading state */}
            {searching && (
              <div className="flex items-center justify-center gap-2 py-6 text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                <span className="text-sm">{t('searching')}</span>
              </div>
            )}

            {/* Empty state */}
            {!searching && query.trim() && results.length === 0 && (
              <CommandEmpty>
                <div className="flex flex-col items-center gap-2 py-2">
                  <Search className="size-8 text-muted-foreground/40" />
                  <p className="text-sm text-muted-foreground">{t('noMatches')}</p>
                  <Button asChild variant="outline" size="sm" className="mt-1 h-11 md:h-8">
                    <Link href={newPersonHref} onClick={() => onOpenChange(false)}>
                      <UserPlus className="mr-1.5 size-3.5" aria-hidden />
                      {t('addNew')}
                    </Link>
                  </Button>
                </div>
              </CommandEmpty>
            )}

            {/* Results */}
            {!searching && results.length > 0 && (
              <CommandGroup>
                {results.map((p) => (
                  <CommandItem
                    key={p.id}
                    value={p.id}
                    onSelect={() => setSelected(p)}
                    onPointerEnter={() => { void personDetailCache.prefetch(p.id); }}
                    onFocus={() => { void personDetailCache.prefetch(p.id); }}
                    className="flex items-center gap-3 py-2.5 px-2 cursor-pointer"
                  >
                    {/* Avatar */}
                    <span className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground">
                      {getInitials(p.givenName, p.surname)}
                      <PortraitOverInitials personId={p.id} />
                    </span>

                    {/* Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium truncate">
                          {p.givenName} {p.surname}
                        </span>
                        {p.sex !== 'U' && (
                          <Badge
                            variant={p.sex === 'M' ? 'default' : 'secondary'}
                            className="text-[10px] px-1.5 py-0 h-4"
                          >
                            {tSex(p.sex)}
                          </Badge>
                        )}
                      </div>
                      {(p.birthDate || p.deathDate) && (
                        <div className="flex items-center gap-1 mt-0.5">
                          <CalendarDays className="size-3 text-muted-foreground" />
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {lifespan(p)}
                          </span>
                        </div>
                      )}
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {/* Prompt state */}
            {!searching && !query.trim() && (
              <div className="flex flex-col items-center gap-2 py-8 text-muted-foreground">
                <Search className="size-8 text-muted-foreground/30" />
                <p className="text-sm">{t('prompt')}</p>
                {config.sexFilter && (
                  <p className="text-xs text-muted-foreground/70">
                    {config.sexFilter === 'M' ? t('filteredMen') : t('filteredWomen')}
                  </p>
                )}
              </div>
            )}
          </CommandList>
        </Command>
      )}
    </div>
  );

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        {/* Same as the new-relative sheet: taller, and the results scroll
            inside it instead of running under the keyboard. */}
        <DrawerContent className="data-[vaul-drawer-direction=bottom]:max-h-[92dvh]">
          <DrawerHeader className="shrink-0 pb-2">
            <DrawerTitle className="flex items-center gap-2">
              <config.icon className="size-4" aria-hidden />
              {t('linkTitle', { relation: relationType })}
            </DrawerTitle>
            <DrawerDescription>{t('linkDescription')}</DrawerDescription>
          </DrawerHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
            {content}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md p-0 gap-0 overflow-hidden"
        showCloseButton={false}
      >
        <DialogHeader className="p-4 pb-0">
          <DialogTitle className="flex items-center gap-2">
            <config.icon className="size-4" aria-hidden />
            {t('linkTitle', { relation: relationType })}
          </DialogTitle>
          <DialogDescription>{t('linkDescription')}</DialogDescription>
        </DialogHeader>
        {content}
      </DialogContent>
    </Dialog>
  );
}
