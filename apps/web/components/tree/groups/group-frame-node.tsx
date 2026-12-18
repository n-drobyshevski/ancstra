'use client';

import { memo } from 'react';
import type { Node, NodeProps } from '@xyflow/react';
import { MapPin } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { groupHue } from './group-colors';
import { placeChips, type GroupFrame } from '../group-frames';
import type { TreeGroup } from './use-tree-groups';

export interface GroupFrameData extends Record<string, unknown> {
  groupId: string;
  color: string;
  kind: 'manual' | 'place';
}
export type GroupFrameNodeType = Node<GroupFrameData, 'groupFrame'>;

export interface GroupChipData extends GroupFrameData {
  name: string;
  label: 'full' | 'name';
  count: number;
  onOpen?: (groupId: string) => void;
}
export type GroupChipNodeType = Node<GroupChipData, 'groupChip'>;

const CHIP_HEIGHT = 20;

/** The tinted rounded rect. Below person cards and lines; no pointer events at all. */
function GroupFrameNodeComponent({ data }: NodeProps<GroupFrameNodeType>) {
  const hue = groupHue(data.color);
  return (
    <div
      data-group-frame={data.groupId}
      className="size-full rounded-xl"
      style={{
        backgroundColor: `color-mix(in oklch, ${hue} 10%, transparent)`,
        border: `1.5px ${data.kind === 'place' ? 'dashed' : 'solid'} ${hue}`,
      }}
    />
  );
}
export const GroupFrameNode = memo(GroupFrameNodeComponent);

/**
 * The label chip: a node of its own, above cards and lines, so a family line
 * crossing the frame's top edge never runs through the name. The wrapper takes
 * no pointer events (not selectable, not draggable); only the button does.
 */
function GroupChipNodeComponent({ data }: NodeProps<GroupChipNodeType>) {
  const t = useTranslations('tree.groups');
  const hue = groupHue(data.color);
  const full = data.label === 'full';
  const text = full ? `${data.name} · ${data.count}` : data.name;
  const title = full ? t('chipTitle', { name: data.name, count: data.count }) : data.name;
  return (
    <button
      type="button"
      data-group-chip={data.groupId}
      onClick={() => data.onOpen?.(data.groupId)}
      title={title}
      aria-label={title}
      className={cn(
        'nodrag nopan pointer-events-auto flex size-full items-center gap-1 rounded-full px-2 text-[11px] font-medium leading-none text-foreground shadow-sm',
        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
      )}
      style={{
        backgroundColor: `color-mix(in oklch, ${hue} var(--group-chip-mix), var(--card))`,
        border: `1px ${data.kind === 'place' ? 'dashed' : 'solid'} ${hue}`,
      }}
    >
      <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: hue }} />
      {data.kind === 'place' && <MapPin className="size-3 shrink-0" aria-hidden />}
      <span className="truncate">{text}</span>
    </button>
  );
}
export const GroupChipNode = memo(GroupChipNodeComponent);

/** Rough chip width: dot + optional pin + text at 11px, capped to the frame. */
function chipWidth(text: string, kind: string, frameWidth: number): number {
  const w = 24 + (kind === 'place' ? 16 : 0) + Math.ceil(text.length * 6.4);
  return Math.max(48, Math.min(w, frameWidth - 24));
}

const fixed = { selectable: false, draggable: false, focusable: false, connectable: false, deletable: false } as const;

/**
 * React Flow nodes for the frames and their chips, frames first (bottom to
 * top). Frames sit at a negative zIndex, under every card and line; chips sit
 * above them. Everything derives from the layout and is never saved.
 */
export function frameNodes(
  frames: readonly GroupFrame[],
  groupsById: ReadonlyMap<string, TreeGroup>,
  onOpen?: (groupId: string) => void,
): Array<GroupFrameNodeType | GroupChipNodeType> {
  const boxes: GroupFrameNodeType[] = [];
  const chips: GroupChipNodeType[] = [];
  const known = frames.filter((f) => groupsById.has(f.groupId));
  const sizes = new Map(
    known.map((f) => {
      const g = groupsById.get(f.groupId)!;
      const text = f.label === 'full' ? `${g.name} · ${f.groupMemberCount}` : g.name;
      return [f.key, { width: chipWidth(text, g.kind, f.width), height: CHIP_HEIGHT }] as const;
    }),
  );
  const spots = new Map(placeChips(known, (f) => sizes.get(f.key)!).map((c) => [c.key, c] as const));
  frames.forEach((f, i) => {
    const g = groupsById.get(f.groupId);
    if (!g) return;
    boxes.push({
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
      ...fixed,
      data: { groupId: g.id, color: g.color, kind: g.kind },
    });
    const width = sizes.get(f.key)!.width;
    const spot = spots.get(f.key)!;
    chips.push({
      id: `group-chip:${f.key}`,
      type: 'groupChip',
      position: { x: spot.x, y: spot.y },
      width,
      height: CHIP_HEIGHT,
      initialWidth: width,
      initialHeight: CHIP_HEIGHT,
      measured: { width, height: CHIP_HEIGHT },
      zIndex: 5 + i,
      ...fixed,
      data: { groupId: g.id, color: g.color, kind: g.kind, name: g.name, label: f.label, count: f.groupMemberCount, onOpen },
    });
  });
  return [...boxes, ...chips];
}
