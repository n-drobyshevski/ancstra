'use client';

import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ChevronsUpDown } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar';

export interface PrefOption<T extends string> {
  value: T;
  label: string;
  /** Shown next to the current value (e.g. a lens colour dot). */
  marker?: ReactNode;
}

/**
 * A settings row for phone menus: icon, name, current value on the right.
 * Tapping opens the choices. Looks like the nav rows around it on purpose,
 * so a preference reads as part of the list, not a widget dropped into it.
 */
export function PrefRow<T extends string>({
  icon: Icon,
  label,
  value,
  options,
  onChange,
  className,
}: {
  className?: string;
  icon: LucideIcon;
  label: string;
  value: T;
  options: PrefOption<T>[];
  onChange: (next: T) => void;
}) {
  const current = options.find((o) => o.value === value);
  return (
    <SidebarMenuItem className={className}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <SidebarMenuButton aria-label={current ? `${label}: ${current.label}` : label}>
            <Icon />
            <span className="flex-1 truncate">{label}</span>
            <span className="flex shrink-0 items-center gap-1.5 text-sidebar-foreground/60">
              {current?.marker}
              {current?.label}
              <ChevronsUpDown className="!size-3.5" aria-hidden />
            </span>
          </SidebarMenuButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" className="min-w-44">
          <DropdownMenuRadioGroup value={value} onValueChange={(v) => { if (v !== value) onChange(v as T); }}>
            {options.map((o) => (
              <DropdownMenuRadioItem key={o.value} value={o.value} className="h-10 gap-2">
                {o.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  );
}
