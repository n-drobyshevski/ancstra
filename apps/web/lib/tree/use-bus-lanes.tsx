'use client';

import { createContext, useCallback, useContext, useMemo } from 'react';
import { useStore, type Edge, type InternalNode, type ReactFlowState } from '@xyflow/react';
import { assignBusLanes, busKey, type Bus } from './bus-lanes';

/** Bus offsets keyed by {@link busKey}; empty when nothing touches. */
export const BusLanesContext = createContext<ReadonlyMap<string, number>>(new Map());

export function useBusOffset(familyId: string | undefined, childTopY: number | undefined): number {
  const lanes = useContext(BusLanesContext);
  if (!familyId || childTopY === undefined) return 0;
  return lanes.get(busKey(familyId, childTopY)) ?? 0;
}

interface Box { cx: number; top: number; bottom: number; w: number; h: number }

function box(n: InternalNode | undefined): Box | null {
  if (!n) return null;
  const w = n.measured?.width ?? n.width;
  const h = n.measured?.height ?? n.height;
  if (!w || !h) return null;
  const { x, y } = n.internals.positionAbsolute;
  return { cx: x + w / 2, top: y, bottom: y + h, w, h };
}

/**
 * Same trunk rule as the parent → child edge: the line comes down from the
 * middle of the couple when both parents sit side by side on one row,
 * otherwise from the parent the edge starts at.
 */
function trunkX(a: Box, b: Box | null): number {
  if (!b) return a.cx;
  const sameRow = Math.abs(a.top + a.h / 2 - (b.top + b.h / 2)) < a.h / 2;
  const adjacent = Math.abs(a.cx - b.cx) <= (a.w + b.w) / 2 + 120;
  return sameRow && adjacent ? (a.cx + b.cx) / 2 : a.cx;
}

/**
 * Lanes for the edges on the canvas, from the cards' measured sizes and
 * positions in the React Flow store. The canvas re-renders only when a lane
 * actually changes, not on every frame of a drag. Must run inside
 * ReactFlowProvider.
 */
export function useBusLanes(edges: Edge[]): ReadonlyMap<string, number> {
  const selector = useCallback((state: ReactFlowState) => {
    const byId = state.nodeLookup;
    const buses: Bus[] = [];
    for (const e of edges) {
      if (e.type !== 'parentChild' || e.hidden) continue;
      const data = e.data as { familyId?: string; coParentId?: string } | undefined;
      if (!data?.familyId) continue;
      const parent = box(byId.get(e.source));
      const child = box(byId.get(e.target));
      if (!parent || !child || child.top <= parent.bottom) continue;
      buses.push({
        familyId: data.familyId,
        trunkX: trunkX(parent, box(data.coParentId ? byId.get(data.coParentId) : undefined)),
        childXs: [child.cx],
        parentBottomY: parent.bottom,
        childTopY: child.top,
      });
    }
    return JSON.stringify([...assignBusLanes(buses)]);
  }, [edges]);
  const signature = useStore(selector);
  return useMemo(() => new Map<string, number>(JSON.parse(signature)), [signature]);
}
