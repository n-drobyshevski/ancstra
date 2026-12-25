'use client';

import { useCallback, useEffect } from 'react';
import type { Node } from '@xyflow/react';
import type { HeldCards } from '@/lib/live/held-cards';
import type { XY } from '@/lib/live/protocol';
import { approach, prefersStill } from '@/lib/live/smooth';
import { TWEEN_MAX_NODES, type Point } from '@/lib/tree/tween-positions';
import { useMotion } from './live-updates';
import { useLatest } from './use-node-tween';

/**
 * Shows cards while other people drag them. Returns `dragged`, which shows the
 * others this user's drags. Saving is separate: see useLayoutSaver, and
 * useLiveLayout for how a dropped card settles.
 */
export function useLiveDrags({ held, layoutId, saves, getNodes, getNode, setNodes, putBack }: {
  /** The cards other people hold. */
  held: HeldCards;
  /** Null while there is no shared layout, and on phones. */
  layoutId: string | null;
  /** Whether this user's moves are saved. If not, nobody else sees them. */
  saves: boolean;
  getNodes: () => Node[];
  getNode: (id: string) => Node | undefined;
  setNodes: (update: (nodes: Node[]) => Node[]) => void;
  /** Moves cards whose drag was never saved to where they belong. */
  putBack: (positions: Map<string, Point>) => void;
}): (positions: Record<string, Point>, done: boolean) => void {
  const motion = useMotion();
  const getPutBack = useLatest(putBack);

  useEffect(() => {
    if (!motion || !layoutId) return;
    let frame = 0;
    let last = 0;
    const placeOf = (id: string) => {
      const node = getNode(id);
      return node?.type === 'person' && !node.dragging ? node.position : undefined;
    };
    /** False when there was nothing left to move. */
    const draw = (share: number) => {
      const moved = held.step(share);
      if (moved.size === 0) return false;
      setNodes((nodes) => nodes.map((n) => {
        const position = n.dragging ? undefined : moved.get(n.id);
        return position ? { ...n, position } : n;
      }));
      return true;
    };
    const step = (now: number) => {
      const more = draw(approach(now - last));
      last = now;
      frame = more ? requestAnimationFrame(step) : 0;
    };
    const unsubscribe = motion.subscribe(() => {
      held.update(motion.tabsOn(layoutId), placeOf, (positions) => getPutBack()(positions));
      if (frame || held.ids().length === 0) return;
      // Every frame draws the whole canvas, so big trees get one per message.
      if (prefersStill() || getNodes().length > TWEEN_MAX_NODES) {
        draw(1);
        return;
      }
      last = performance.now();
      frame = requestAnimationFrame(step);
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      held.clear();
    };
  }, [motion, layoutId, held, getNodes, getNode, setNodes, getPutBack]);

  return useCallback((positions, done) => {
    const ids = Object.keys(positions);
    if (ids.length === 0) return;
    for (const id of ids) held.release(id);
    if (!motion || !layoutId || !saves) return;
    const cards: Record<string, XY> = {};
    for (const id of ids) cards[id] = [positions[id].x, positions[id].y];
    motion.dragging(cards, done);
  }, [held, motion, layoutId, saves]);
}
