'use client';

import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { AlertTriangle } from 'lucide-react';
import type { CanvasNodeData } from './canvas-utils';
import { FACT_TYPE_LABELS } from '../extraction/types';

type ConflictNodeType = Node<CanvasNodeData, 'conflict'>;

function ConflictNodeComponent({ data, selected }: NodeProps<ConflictNodeType>) {
  const info = data.conflictInfo;
  if (!info) return null;

  const label = (FACT_TYPE_LABELS as Record<string, string>)[info.factType] ?? info.factType;
  const maxShow = 3;
  const shown = info.values.slice(0, maxShow);
  const remaining = info.values.length - maxShow;

  return (
    <>
      <Handle
        type="target"
        position={Position.Left}
        className="!w-2 !h-2 !bg-muted-foreground/40"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!w-2 !h-2 !bg-muted-foreground/40"
      />
      <div
        className={`w-[160px] rounded-lg bg-status-error-bg border border-status-error-text/30 shadow-sm transition-all ${
          selected ? 'ring-2 ring-indigo-500 shadow-md' : ''
        }`}
      >
        <div className="p-3 space-y-2 text-center">
          <AlertTriangle className="mx-auto size-5 text-red-500" />
          <p className="text-[12px] font-semibold text-status-error-text">
            {label}
          </p>
          <div className="space-y-0.5">
            {shown.map((val, i) => (
              <p
                key={i}
                className="text-[11px] text-status-error-text truncate"
              >
                {val}
              </p>
            ))}
            {remaining > 0 && (
              <p className="text-[10px] text-status-error-text/80">
                +{remaining} more
              </p>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

export const ConflictNode = memo(ConflictNodeComponent);
