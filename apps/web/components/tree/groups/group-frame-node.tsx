'use client';

import { memo } from 'react';
import type { Node, NodeProps } from '@xyflow/react';
import { MapPin } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { groupHue } from './group-colors';
import type { GroupFrame } from '../group-frames';
import type { TreeGroup } from './use-tree-groups';

export interface GroupFrameData extends Record<string, unknown> {
  groupId: string;
  name: string;
  color: string;
  kind: 'manual' | 'place';
  label: 'full' | 'name';
  count: number;
  onOpen?: (groupId: string) => void;
}
export type GroupFrameNodeType = Node<GroupFrameData, 'groupFrame'>;

function GroupFrameNodeComponent({ data }: NodeProps<GroupFrameNodeType>) {
  const t = useTranslations('tree.groups');
  const hue = groupHue(data.color);
  const full = data.label === 'full';
  const text = full ? `${data.name} · ${data.count}` : data.name;
  return (
    <div
      data-group-frame={data.groupId}
      className="relative size-full rounded-xl"
      style={{
        backgroundColor: `color-mix(in oklch, ${hue} 10%, transparent)`,
        border: `1.5px ${data.kind === 'place' ? 'dashed' : 'solid'} ${hue}`,
      }}
    >
      {/* Wrapper has pointer-events: none (not selectable, not draggable); only the chip takes clicks. */}
      <button
        type="button"
        onClick={() => data.onOpen?.(data.groupId)}
        title={full ? t('chipTitle', { name: data.name, count: data.count }) : data.name}
        aria-label={full ? t('chipTitle', { name: data.name, count: data.count }) : data.name}
        className={cn(
          'nodrag nopan pointer-events-auto absolute left-3 top-0 flex h-5 max-w-[calc(100%-1.5rem)] -translate-y-1/2 items-center gap-1',
          'rounded-full px-2 text-[11px] font-medium leading-none text-foreground shadow-sm',
          'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
        )}
        style={{
          backgroundColor: `color-mix(in oklch, ${hue} 22%, var(--card))`,
          border: `1px ${data.kind === 'place' ? 'dashed' : 'solid'} ${hue}`,
        }}
      >
        <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: hue }} />
        {data.kind === 'place' && <MapPin className="size-3 shrink-0" aria-hidden />}
        <span className="truncate">{text}</span>
      </button>
    </div>
  );
}

export const GroupFrameNode = memo(GroupFrameNodeComponent);

/** React Flow nodes for the frames, bottom first. They sit below every card and line. */
export function frameNodes(
  frames: readonly GroupFrame[],
  groupsById: ReadonlyMap<string, TreeGroup>,
  onOpen?: (groupId: string) => void,
): GroupFrameNodeType[] {
  const out: GroupFrameNodeType[] = [];
  frames.forEach((f, i) => {
    const g = groupsById.get(f.groupId);
    if (!g) return;
    out.push({
      id: `group-frame:${f.key}`,
      type: 'groupFrame',
      position: { x: f.x, y: f.y },
      width: f.width,
      height: f.height,
      initialWidth: f.width,
      initialHeight: f.height,
      measured: { width: f.width, height: f.height },
      // Below person cards (0) and lines; larger frames lower, so inner ones stay on top.
      zIndex: -1000 + i,
      selectable: false,
      draggable: false,
      focusable: false,
      connectable: false,
      deletable: false,
      data: { groupId: g.id, name: g.name, color: g.color, kind: g.kind, label: f.label, count: f.groupMemberCount, onOpen },
    });
  });
  return out;
}
