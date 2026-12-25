'use client';

import { Fragment, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useIsMobile } from '@/hooks/use-mobile';

export interface AddMenuItem {
  label: string;
  /** Button text in the compact layout, e.g. "Link". */
  shortLabel?: string;
  /** One line under the label, in the phone sheet's first group only. */
  hint?: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

export interface AddMenuGroup {
  /** Heading over the group, e.g. "Father". Leave out for a single group. */
  label?: string;
  items: AddMenuItem[];
}

/**
 * The choices behind an Add button. On phones a bottom action sheet:
 * full-width rows with room for a hint, grouped under headings, and a
 * Cancel at the thumb. A narrow dropdown there wrapped every label onto
 * two lines and put small targets far from the hand. On desktop it stays
 * a dropdown, with the same groups as labelled sections.
 */
export function AddRelativeMenu({
  trigger,
  title,
  description,
  groups,
  compact = false,
}: {
  /** The button that opens it (rendered asChild). */
  trigger: React.ReactElement;
  /** Sheet title on phones, e.g. "Add a parent". */
  title: string;
  /** Shown under the title on phones; otherwise for screen readers only. */
  description?: string;
  groups: AddMenuGroup[];
  /**
   * One row per group on phones: its label, then a button per item. For
   * many groups (all five relations), where a row per item runs too tall.
   */
  compact?: boolean;
}) {
  const isMobile = useIsMobile();
  const t = useTranslations('persons.detail.record.addSheet');
  const [open, setOpen] = useState(false);

  if (isMobile) {
    const pick = (item: AddMenuItem) => () => {
      setOpen(false);
      // Let the sheet start closing before a dialog opens on top of it.
      window.setTimeout(item.onSelect, 0);
    };
    return (
        <Drawer open={open} onOpenChange={setOpen}>
          <DrawerTrigger asChild>{trigger}</DrawerTrigger>
          <DrawerContent>
            <DrawerHeader className="pb-2 group-data-[vaul-drawer-direction=bottom]/drawer-content:text-left">
              <DrawerTitle>{title}</DrawerTitle>
              <DrawerDescription className={description ? undefined : 'sr-only'}>
                {description ?? t('description')}
              </DrawerDescription>
            </DrawerHeader>
            {compact ? (
              <ul className="mx-4 divide-y overflow-y-auto rounded-lg border bg-card">
                {groups.map((group, gi) => (
                  <li key={group.label ?? gi} className="flex min-h-14 items-center gap-2 py-1.5 pl-3 pr-1.5">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{group.label}</span>
                    {group.items.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={pick(item)}
                        aria-label={item.label}
                        className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-md border px-3 text-sm active:bg-muted"
                      >
                        <item.icon className="size-4 text-muted-foreground" aria-hidden />
                        {item.shortLabel ?? item.label}
                      </button>
                    ))}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="space-y-4 overflow-y-auto px-4 pb-2">
                {groups.map((group, gi) => (
                  <section key={group.label ?? gi} aria-label={group.label}>
                    {group.label && (
                      <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{group.label}</h3>
                    )}
                    <ul className="divide-y overflow-hidden rounded-lg border bg-card">
                      {group.items.map((item) => (
                        <li key={item.label}>
                          <button
                            type="button"
                            onClick={pick(item)}
                            className="flex min-h-14 w-full items-center gap-3 px-3 py-2.5 text-left active:bg-muted"
                          >
                            <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                              <item.icon className="size-4" aria-hidden />
                            </span>
                            <span className="min-w-0">
                              <span className="block text-sm font-medium">{item.label}</span>
                              {/* Hints explain the two choices once; later groups repeat them. */}
                              {item.hint && gi === 0 && (
                                <span className="block text-xs text-muted-foreground">{item.hint}</span>
                              )}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
            <div className="px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <DrawerClose asChild>
                <button
                  type="button"
                  className="h-12 w-full rounded-lg border text-sm font-medium active:bg-muted"
                >
                  {t('cancel')}
                </button>
              </DrawerClose>
            </div>
          </DrawerContent>
        </Drawer>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-60">
        {groups.map((group, gi) => (
          <Fragment key={group.label ?? gi}>
            {gi > 0 && <DropdownMenuSeparator />}
            <DropdownMenuGroup>
              {group.label && (
                <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                  {group.label}
                </DropdownMenuLabel>
              )}
              {group.items.map((item) => (
                <DropdownMenuItem key={item.label} onSelect={item.onSelect} className="whitespace-nowrap">
                  <item.icon className="mr-2 size-4" aria-hidden />
                  {item.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
