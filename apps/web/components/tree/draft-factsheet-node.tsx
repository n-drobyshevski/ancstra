'use client';

import { useState, useEffect } from 'react';
import { Handle, Position } from '@xyflow/react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useFactTypeLabel, useFactValue } from '@/components/research/shared/labels';
import { FactsheetStatusLabel } from '@/components/research/shared/status-label';
import { ActionError } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  useFactsheetDetail,
  useFactsheetDuplicates,
  promoteFactsheet,
} from '@/lib/research/factsheet-client';

interface DraftFactsheetNodeData {
  factsheetId: string;
  onPromoted: () => void;
  onCancel: () => void;
  [key: string]: unknown;
}

const PREVIEW_FACTS = 3;

/** A factsheet dropped on the tree: add it as a person, or its facts to someone already there. */
export function DraftFactsheetNode({ data }: { data: DraftFactsheetNodeData }) {
  const { factsheetId, onPromoted, onCancel } = data;
  const t = useTranslations('tree.draftFactsheet');
  const tHandles = useTranslations('tree.node.handles');
  const label = useFactTypeLabel();
  const valueText = useFactValue();
  const { detail, isLoading } = useFactsheetDetail(factsheetId);
  const { matches, isLoading: matching } = useFactsheetDuplicates(factsheetId, true);
  const [adding, setAdding] = useState(false);

  // Escape key cancels
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onCancel]);

  if (isLoading || !detail) {
    return <div className="w-[240px] rounded-lg border bg-card p-4 text-xs text-muted-foreground shadow-md">{t('loading')}</div>;
  }

  const hasLinks = detail.links.length > 0;
  const match = matches[0];
  const matchName = match ? [match.givenName, match.surname].filter(Boolean).join(' ') : '';

  const add = async (input: Parameters<typeof promoteFactsheet>[1], done: string) => {
    setAdding(true);
    try {
      await promoteFactsheet(factsheetId, input, 'Added from the tree');
      toast.success(done);
      onPromoted();
    } catch (err) {
      const code = err instanceof ActionError ? err.code : null;
      toast.error(t(code === 'FactsheetNotPromotable' ? 'notReady' : code === 'ClusterFamilyInvalid' ? 'linksWrong' : 'failed'));
    } finally {
      setAdding(false);
    }
  };

  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Handle type="target" position={Position.Top} className="!bg-primary" />
        </TooltipTrigger>
        <TooltipContent side="top" className="text-xs">{tHandles('parents')}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Handle type="source" position={Position.Bottom} className="!bg-primary" />
        </TooltipTrigger>
        <TooltipContent side="bottom" className="text-xs">{tHandles('children')}</TooltipContent>
      </Tooltip>

      <div className="nowheel w-[240px] space-y-3 rounded-lg border border-dashed border-primary bg-card p-3 text-xs shadow-md">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 text-sm font-medium wrap-break-word">{detail.title}</p>
          <Button variant="ghost" size="icon-xs" onClick={onCancel} aria-label={t('cancelAriaLabel')}><X /></Button>
        </div>
        {detail.status === 'ready' && <FactsheetStatusLabel status="ready" />}

        {detail.facts.length === 0
          ? <p className="text-muted-foreground">{t('factsCount', { count: 0 })}</p>
          : (
            <dl className="space-y-0.5">
              {detail.facts.slice(0, PREVIEW_FACTS).map((f) => (
                <div key={f.id} className="flex gap-2">
                  <dt className="w-20 shrink-0 truncate text-muted-foreground">{label(f.factType)}</dt>
                  <dd className="truncate">{valueText(f.factType, f.factValue)}</dd>
                </div>
              ))}
            </dl>
          )}
        {detail.facts.length > PREVIEW_FACTS && (
          <p className="text-muted-foreground">{t('more', { count: detail.facts.length - PREVIEW_FACTS })}</p>
        )}

        {matching && <p className="text-muted-foreground">{t('checkingDuplicates')}</p>}
        {match && (
          <div className="space-y-1.5">
            <p>{t('possibleMatch', { name: matchName, score: Math.round(match.score * 100) })}</p>
            <Button
              variant="outline"
              size="sm"
              className="h-auto min-h-7 w-full whitespace-normal"
              disabled={adding}
              onClick={() => add({ mergeInto: match.personId }, t('merged', { name: matchName }))}
            >
              {t('mergeIntoThis')}
            </Button>
          </div>
        )}
        <Button
          size="sm"
          className="h-auto min-h-7 w-full whitespace-normal"
          disabled={adding}
          onClick={() => add({ withLinked: hasLinks }, t('added'))}
        >
          {t(adding ? 'adding' : hasLinks ? 'addWithLinked' : 'addPerson')}
        </Button>
      </div>
    </TooltipProvider>
  );
}
