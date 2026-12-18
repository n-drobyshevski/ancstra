'use client';

import { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Check, ChevronsUpDown, Plus, Settings2 } from 'lucide-react';
import type { Role } from '@ancstra/auth';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command';
import { Skeleton } from '@/components/ui/skeleton';
import { RoleGate } from '@/components/auth/role-gate';
import { trpc } from '@/lib/trpc/client';
import { routing } from '@/i18n/routing';
import { cn } from '@/lib/utils';

/** Beyond this many families the list gets a search box. */
const SEARCH_THRESHOLD = 7;

/**
 * Muted, fixed-lightness tones so each family gets a stable, distinguishable
 * mark without turning the header into confetti. Picked by a hash of the id,
 * so the colour never changes between visits or reorders.
 */
const MARK_TONES = [
  'oklch(0.62 0.07 250)',
  'oklch(0.62 0.07 160)',
  'oklch(0.62 0.07 40)',
  'oklch(0.62 0.07 310)',
  'oklch(0.62 0.07 90)',
  'oklch(0.62 0.07 200)',
];

function toneFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return MARK_TONES[h % MARK_TONES.length];
}

export function FamilyMark({ id, name, className }: { id: string; name: string; className?: string }) {
  const letter = name.trim().charAt(0).toUpperCase() || '·';
  return (
    <span
      aria-hidden
      className={cn('grid size-5 shrink-0 place-items-center rounded-[5px] text-[11px] font-semibold text-white', className)}
      style={{ backgroundColor: toneFor(id) }}
    >
      {letter}
    </span>
  );
}

/**
 * Where to land after switching: the same section in the other family, never
 * a record page — `/persons/<id>` from one family does not exist in another.
 */
export function sectionPathFor(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  const locale = (routing.locales as readonly string[]).includes(parts[0] ?? '') ? parts.shift() : undefined;
  const section = parts[0] ?? 'dashboard';
  // Research sub-sections are lists, so keep them; everything deeper is a record.
  const keep = section === 'research' && (parts[1] === 'factsheets' || parts[1] === 'threads')
    ? [section, parts[1]]
    : [section];
  return '/' + [locale, ...keep].filter(Boolean).join('/');
}

/**
 * Placeholder with the trigger's own footprint: on phones a 44px button
 * holding the family mark, wider screens the mark and the name. A plain
 * name-width bar on phones pushed the page title right and then let it jump
 * back when the 44px button arrived.
 */
export function FamilySwitcherSkeleton() {
  return (
    <div
      aria-hidden
      className="-ml-1 flex h-8 items-center gap-2 px-1.5 max-sm:ml-0 max-sm:size-11 max-sm:shrink-0 max-sm:justify-center max-sm:px-0"
    >
      <Skeleton className="size-5 shrink-0 rounded-[5px]" />
      <Skeleton className="h-4 w-28 max-sm:hidden" />
    </div>
  );
}

type FamilyRow = { id: string; name: string; role: string; isActive: boolean };

export function FamilySwitcher() {
  const t = useTranslations('navigation.familySwitcher');
  const tRoles = useTranslations('common.lens.roles');
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const familiesQuery = trpc.family.listMine.useQuery(undefined, { staleTime: 60_000 });

  if (familiesQuery.isLoading) {
    return <FamilySwitcherSkeleton />;
  }

  const families = (familiesQuery.data ?? []) as FamilyRow[];
  if (families.length === 0) return null;

  // The server marks the family this request resolved to; the list is ordered
  // by last visit, so the first row is the right guess if nothing is marked.
  const active = families.find((f) => f.isActive) ?? families[0];
  const roleLabel = (role: string) => (tRoles.has(role as Role) ? tRoles(role as Role) : role);

  function switchTo(id: string) {
    if (id === active.id) {
      setOpen(false);
      return;
    }
    setSwitchingTo(id);
    // A full navigation on purpose: every client cache (tree layout, person
    // details, query results) belongs to the old family and must not leak.
    window.location.assign(`${sectionPathFor(pathname)}?family=${encodeURIComponent(id)}`);
  }

  const switching = switchingTo ? families.find((f) => f.id === switchingTo) : null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          // Phones: just the family mark, a 44px button (like a workspace
          // icon); the name is in the label and in the list it opens.
          className="-ml-1 flex h-8 min-w-0 items-center gap-2 rounded-md px-1.5 text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-accent max-sm:ml-0 max-sm:size-11 max-sm:shrink-0 max-sm:justify-center max-sm:px-0"
          aria-label={t('triggerLabel', { name: active.name })}
          disabled={!!switching}
        >
          <FamilyMark id={(switching ?? active).id} name={(switching ?? active).name} />
          <span className="truncate font-medium max-w-[9rem] sm:max-w-[16rem] max-sm:hidden">
            {switching ? t('switching', { name: switching.name }) : active.name}
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground max-sm:hidden" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command>
          {families.length > SEARCH_THRESHOLD && <CommandInput placeholder={t('search')} />}
          <CommandList>
            <CommandEmpty>{t('empty')}</CommandEmpty>
            <CommandGroup heading={t('heading')}>
              {families.map((f) => (
                <CommandItem
                  key={f.id}
                  value={`${f.name} ${f.id}`}
                  onSelect={() => switchTo(f.id)}
                  className="gap-2.5 py-2"
                >
                  <FamilyMark id={f.id} name={f.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{f.name}</span>
                    <span className="block text-xs text-muted-foreground">{roleLabel(f.role)}</span>
                  </span>
                  {f.id === active.id && <Check className="size-4 shrink-0" aria-label={t('current')} />}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup>
              <RoleGate permission="members:manage">
                <CommandItem value="__settings" onSelect={() => { setOpen(false); router.push('/settings/family'); }}>
                  <Settings2 className="size-4 text-muted-foreground" />
                  {t('settings')}
                </CommandItem>
              </RoleGate>
              <CommandItem value="__create" onSelect={() => { setOpen(false); router.push('/create-family'); }}>
                <Plus className="size-4 text-muted-foreground" />
                {t('create')}
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
