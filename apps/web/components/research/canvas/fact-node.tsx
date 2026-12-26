// apps/web/components/research/canvas/fact-node.tsx
import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { FactNodeData } from './factsheet-graph-utils';
import { ConfidenceChip } from '@/components/confidence/confidence-chip';
import type { Confidence } from '@ancstra/db';
import { useFactTypeLabel } from '../shared/labels';

type FactNodeType = Node<FactNodeData, 'factNode'>;

const CONFIDENCE_COLORS: Record<string, string> = {
  high: '#22c55e',
  medium: '#f59e0b',
  low: '#ef4444',
  disputed: '#dc2626',
};

function FactNodeComponent({ data }: NodeProps<FactNodeType>) {
  const { fact, hasConflict } = data;
  const typeLabel = useFactTypeLabel();
  const borderColor = CONFIDENCE_COLORS[fact.confidence] ?? CONFIDENCE_COLORS.medium;
  const label = typeLabel(fact.factType);

  return (
    <>
      <Handle type="target" position={Position.Left} className="!w-1.5 !h-1.5 !bg-muted-foreground/40" />
      <Handle type="target" position={Position.Right} className="!w-1.5 !h-1.5 !bg-muted-foreground/40" />
      <div
        className={`w-[130px] rounded-md bg-card border shadow-sm ${
          hasConflict ? 'ring-2 ring-destructive animate-pulse' : ''
        }`}
        style={{ borderLeftWidth: 3, borderLeftColor: borderColor }}
      >
        <div className="p-1.5">
          <div className="text-[10px] font-semibold text-foreground">{label}</div>
          <div className="text-[10px] text-muted-foreground truncate">{fact.factValue}</div>
          <div className="flex items-center gap-1 mt-1">
            <ConfidenceChip band={(fact.confidence as Confidence) ?? 'unknown'} inert />
          </div>
        </div>
      </div>
    </>
  );
}

export const FactNode = memo(FactNodeComponent);
