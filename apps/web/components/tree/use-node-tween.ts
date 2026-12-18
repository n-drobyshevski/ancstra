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
 * the glide. A new move cancels the one in progress.
 */
export function useNodeTween(getNodes: () => Node[], setNodes: SetNodes) {
  const frame = useRef<number | null>(null);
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
      const current = getNodes();
      const from = new Map(current.map((n) => [n.id, n.position] as const));
      const still =
        current.length > TWEEN_MAX_NODES ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (still) {
        setNodes((nds) => tweenNodes(nds, from, target, 1));
        onDone();
        return;
      }
      const startedAt = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - startedAt) / TWEEN_DURATION_MS);
        setNodes((nds) => tweenNodes(nds, from, target, easeInOutCubic(t)));
        if (t < 1) {
          frame.current = requestAnimationFrame(step);
        } else {
          frame.current = null;
          onDone();
        }
      };
      frame.current = requestAnimationFrame(step);
    },
    [getNodes, setNodes],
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
