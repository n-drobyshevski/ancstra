'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { Node } from '@xyflow/react';
import {
  TWEEN_DURATION_MS,
  TWEEN_MAX_NODES,
  easeInOutCubic,
  tweenNodes,
  type Point,
} from '@/lib/tree/tween-positions';

type SetNodes = (update: (nodes: Node[]) => Node[]) => void;

/**
 * Returns `moveNodesTo(target, onDone)`, which glides the canvas's cards to
 * new positions. Big trees and reduced-motion users get the jump without
 * the glide. A move that starts during another takes over from where the
 * cards are, and still brings the first one's cards to their place. A card
 * the user picks up on the way is theirs, and `isTaken` names cards that
 * something else is moving.
 */
export function useNodeTween(getNodes: () => Node[], setNodes: SetNodes, isTaken: (id: string) => boolean = () => false) {
  const frame = useRef<number | null>(null);
  const unfinished = useRef<Map<string, Point>>(new Map());
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  return useCallback(
    (target: ReadonlyMap<string, Point>, onDone: () => void) => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      const goal = new Map([...unfinished.current, ...target]);
      unfinished.current = goal;
      const dropHeld = () => {
        for (const n of getNodes()) if (n.dragging || isTaken(n.id)) goal.delete(n.id);
      };
      dropHeld();
      const current = getNodes();
      const from = new Map(current.map((n) => [n.id, n.position] as const));
      const still =
        current.length > TWEEN_MAX_NODES ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (still) {
        unfinished.current = new Map();
        setNodes((nds) => tweenNodes(nds, from, goal, 1));
        onDone();
        return;
      }
      const startedAt = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - startedAt) / TWEEN_DURATION_MS);
        dropHeld();
        setNodes((nds) => tweenNodes(nds, from, goal, easeInOutCubic(t)));
        if (t < 1) {
          frame.current = requestAnimationFrame(step);
        } else {
          frame.current = null;
          unfinished.current = new Map();
          onDone();
        }
      };
      frame.current = requestAnimationFrame(step);
    },
    [getNodes, setNodes, isTaken],
  );
}

/**
 * A stable function that returns the latest `value`, for callbacks that
 * run later (after a fetch, from a toast) and must not see a stale one.
 */
export function useLatest<T>(value: T): () => T {
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  return useCallback(() => latest.current, []);
}

/**
 * Positions to keep for people about to appear on the canvas, such as
 * where a draft card was dropped before it was saved. `take()` hands them
 * over once and forgets them.
 */
export function usePendingPositions() {
  const pending = useRef(new Map<string, Point>());
  const pin = useCallback((id: string, at: Point) => {
    pending.current.set(id, at);
  }, []);
  const take = useCallback(() => {
    const out = pending.current;
    pending.current = new Map();
    return out;
  }, []);
  return { pin, take };
}
