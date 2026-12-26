'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

export interface UnconfirmedToggleProps {
  /** How many unconfirmed people have no link to the family. */
  count: number;
  shown: boolean;
  onChange: (shown: boolean) => void;
}

/** Brings the hidden unconfirmed people back, or hides them again. */
export function UnconfirmedToggle({ count, shown, onChange }: UnconfirmedToggleProps) {
  const t = useTranslations('tree.unconfirmed');
  if (count === 0) return null;
  const Icon = shown ? Eye : EyeOff;
  const hint = t(shown ? 'hide' : 'show', { count });
  return (
    <Button
      variant={shown ? 'default' : 'secondary'}
      size="sm"
      className="h-7 gap-1.5 text-xs"
      aria-pressed={shown}
      aria-label={hint}
      title={hint}
      onClick={() => onChange(!shown)}
    >
      <Icon className="size-3.5" aria-hidden />
      <span className="tabular-nums @max-5xl/toolbar:hidden">{t('count', { count })}</span>
      {/* No room for the word: the number alone, as on the Groups button. */}
      <span className="hidden tabular-nums @max-5xl/toolbar:inline">{count}</span>
    </Button>
  );
}
