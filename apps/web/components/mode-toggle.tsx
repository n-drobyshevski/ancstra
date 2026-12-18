'use client';

import { PrefRow } from '@/components/ui/pref-row';
import { useIsHydrated } from '@/hooks/use-is-hydrated';
import { Moon, Sun, SunMoon } from 'lucide-react';
import { useTheme } from 'next-themes';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/** Phone menus: theme as a settings row. */
export function ThemePrefRow() {
  const { theme, setTheme } = useTheme();
  const t = useTranslations('common.theme');
  const hydrated = useIsHydrated();
  // The stored theme is only known on the client; render nothing selected
  // rather than a wrong guess on the server.
  const value = hydrated ? ((theme as 'light' | 'dark' | 'system' | undefined) ?? 'system') : ('' as 'system');
  return (
    <PrefRow
      icon={SunMoon}
      label={t('label')}
      value={value}
      onChange={setTheme}
      options={[
        { value: 'light', label: t('light') },
        { value: 'dark', label: t('dark') },
        { value: 'system', label: t('system') },
      ]}
    />
  );
}

export function ModeToggle() {
  const { setTheme } = useTheme();
  const t = useTranslations('common.theme');

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8">
          <Sun className="size-4 scale-100 rotate-0 transition-all dark:scale-0 dark:-rotate-90" />
          <Moon className="absolute size-4 scale-0 rotate-90 transition-all dark:scale-100 dark:rotate-0" />
          <span className="sr-only">{t('toggle')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => setTheme('light')}>
          {t('light')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme('dark')}>
          {t('dark')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme('system')}>
          {t('system')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
