'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useFactValue } from './labels';
import { SourceLink } from './source-link';

export interface ConflictOption {
  id: string;
  value: string;
  confidence: 'high' | 'medium' | 'low' | 'unknown';
  quote: string | null;
  sourceTitle: string | null;
  sourceUrl: string | null;
}

interface ConflictChoiceProps {
  factType: string;
  options: ConflictOption[];
  pending: boolean;
  /** Name of the group for screen readers. */
  label: string;
  onKeep: (acceptedId: string, rejectedIds: string[]) => void;
}

/** Pick the right value among facts that disagree, with the evidence for each. */
export function ConflictChoice({ factType, options, pending, label, onKeep }: ConflictChoiceProps) {
  const t = useTranslations('research');
  const valueText = useFactValue();
  const name = useId();
  const [chosen, setChosen] = useState<string | null>(null);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (chosen) onKeep(chosen, options.filter((o) => o.id !== chosen).map((o) => o.id));
      }}
    >
      <fieldset disabled={pending}>
        <legend className="sr-only">{label}</legend>
        <div className="divide-y divide-border rounded-md border border-border">
          {options.map((o) => (
            <label
              key={o.id}
              className={cn(
                'flex cursor-pointer gap-3 px-3 py-2.5 has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-ring',
                chosen === o.id && 'bg-muted/60',
              )}
            >
              <input
                type="radio"
                name={name}
                value={o.id}
                checked={chosen === o.id}
                onChange={() => setChosen(o.id)}
                className="mt-1 size-4 shrink-0 accent-primary outline-none"
              />
              <span className="min-w-0 space-y-1">
                <span className="block text-sm font-medium wrap-break-word">{valueText(factType, o.value)}</span>
                {o.quote && <q className="block text-sm wrap-break-word text-foreground/80">{o.quote}</q>}
                <span className="block text-xs text-foreground/70">
                  {o.sourceTitle ? <SourceLink title={o.sourceTitle} url={o.sourceUrl} /> : t('conflict.noSource')}
                  {' · '}
                  {t(`confidence.${o.confidence}`)}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <Button type="submit" variant="outline" className="mt-3" disabled={!chosen || pending}>
        {t(pending ? 'conflict.keeping' : 'conflict.keep')}
      </Button>
    </form>
  );
}
