'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  ConnectionMode, Controls, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { FactsheetEntry } from '@ancstra/research';
import { FactsheetStatusLabel } from '@/components/research/shared/status-label';
import { Link } from '@/i18n/navigation';
import { layoutGraph, NODE_HEIGHT, NODE_WIDTH, sidesFor, type GraphLink, type Side } from './graph-layout';
import { LinkDialog } from './link-dialog';

type SheetNode = Node<{ sheet: FactsheetEntry }, 'sheet'>;

const SIDES: Record<Side, Position> = {
  top: Position.Top, bottom: Position.Bottom, left: Position.Left, right: Position.Right,
};

function SheetCard({ data: { sheet } }: NodeProps<SheetNode>) {
  const t = useTranslations('factsheet.list');
  return (
    <>
      {Object.entries(SIDES).map(([side, position]) => (
        <Handle
          key={side}
          id={side}
          type="source"
          position={position}
          className="size-2.5! border-border! bg-muted-foreground! after:absolute after:-inset-2 after:content-['']"
        />
      ))}
      <Link
        href={`/research/factsheets?fs=${sheet.id}`}
        style={{ width: NODE_WIDTH, height: NODE_HEIGHT }}
        className="nopan pointer-events-auto flex flex-col justify-center rounded-md border border-border bg-card px-3 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="truncate text-sm font-medium" title={sheet.title}>{sheet.title}</span>
        <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          {t('facts', { count: sheet.factCount })}
          {sheet.status === 'ready' && <FactsheetStatusLabel status="ready" />}
        </span>
      </Link>
    </>
  );
}

const nodeTypes = { sheet: SheetCard };

interface FactsheetGraphProps {
  sheets: FactsheetEntry[];
  links: GraphLink[];
}

/** Open factsheets as a small tree. Drawing a line between two asks how they are related. */
export function FactsheetGraph({ sheets, links }: FactsheetGraphProps) {
  const tr = useTranslations('research.linkedAs');
  const [joining, setJoining] = useState<{ sheet: FactsheetEntry; target: FactsheetEntry } | null>(null);

  const { nodes, edges } = useMemo(() => {
    const at = layoutGraph(sheets.map((s) => s.id), links);
    return {
      nodes: sheets.map((sheet): SheetNode => ({ id: sheet.id, type: 'sheet', position: at.get(sheet.id)!, data: { sheet } })),
      edges: links.map((l): Edge => {
        const isParent = l.relation === 'parent_child';
        const [sourceHandle, targetHandle] = sidesFor(at.get(l.from)!, at.get(l.to)!);
        return {
          id: l.id, source: l.from, target: l.to, sourceHandle, targetHandle, type: 'smoothstep',
          style: { stroke: 'var(--muted-foreground)', strokeWidth: 1.5, strokeDasharray: isParent ? undefined : '4 3' },
          // A solid line down is always parent to child; the rest say what they are.
          ...(l.relation !== 'parent_child' && {
            label: tr(l.relation),
            labelStyle: { fill: 'var(--foreground)', fontSize: 12 },
            labelBgStyle: { fill: 'var(--background)' },
          }),
        };
      }),
    };
  }, [sheets, links, tr]);

  return (
    <>
      <div className="h-[calc(100dvh-15rem)] min-h-80 overflow-hidden rounded-lg border border-border bg-background">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          nodesDraggable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          connectionMode={ConnectionMode.Loose}
          isValidConnection={({ source, target }) => source !== target}
          onConnect={({ source, target }) => {
            const sheet = sheets.find((s) => s.id === source);
            const other = sheets.find((s) => s.id === target);
            if (sheet && other) setJoining({ sheet, target: other });
          }}
          fitView
          // Never so small that names cannot be read; a wide family is dragged instead.
          fitViewOptions={{ minZoom: 0.7, maxZoom: 1 }}
          minZoom={0.2}
          proOptions={{ hideAttribution: true }}
        >
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      {joining && (
        <LinkDialog sheet={joining.sheet} target={joining.target} open onOpenChange={(open) => { if (!open) setJoining(null); }} />
      )}
    </>
  );
}
