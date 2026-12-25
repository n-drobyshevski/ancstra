'use client';

import { PrefRow } from '@/components/ui/pref-row';
import { useIsHydrated } from '@/hooks/use-is-hydrated';
import { SunMoon } from 'lucide-react';
import { useTheme } from 'next-themes';
import { useTranslations } from 'next-intl';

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
