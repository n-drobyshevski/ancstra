'use client';

import { RadioGroup } from 'radix-ui';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { TreeGroupColor } from '@ancstra/db';
import { GROUP_COLORS, groupHue } from './group-colors';

/** Eight swatches as one radio group: arrow keys move, space picks. */
export function GroupColorPicker({
  value,
  onChange,
  labelledBy,
}: {
  value: TreeGroupColor;
  onChange: (c: TreeGroupColor) => void;
  labelledBy?: string;
}) {
  const t = useTranslations('tree.groups.colours');
  return (
    <RadioGroup.Root
      value={value}
      onValueChange={(v) => onChange(v as TreeGroupColor)}
      aria-labelledby={labelledBy}
      className="flex flex-wrap gap-2"
    >
      {GROUP_COLORS.map((c) => (
        <RadioGroup.Item
          key={c}
          value={c}
          aria-label={t(c)}
          title={t(c)}
          className="flex size-7 items-center justify-center rounded-full border-2 border-transparent outline-none transition-shadow focus-visible:ring-3 focus-visible:ring-ring/60 data-[state=checked]:border-foreground"
          style={{ backgroundColor: groupHue(c) }}
        >
          <RadioGroup.Indicator>
            <Check className="size-3.5 text-background" aria-hidden />
          </RadioGroup.Indicator>
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
