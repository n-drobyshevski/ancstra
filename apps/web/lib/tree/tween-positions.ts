import type { Node } from '@xyflow/react';

export type Point = { x: number; y: number };

/** Moves past this many cards jump instead of gliding: every frame re-renders the canvas. */
export const TWEEN_MAX_NODES = 800;
export const TWEEN_DURATION_MS = 450;

/** Ease-in-out (cubic): starts and lands softly, so the eye can follow a card. */
export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/**
 * Nodes at progress `t` (0..1, already eased) of the way from `from` to
 * `to`. Nodes missing from either map, such as unsaved drafts, keep their
 * place. Returns the same node object when it doesn't move.
 */
export function tweenNodes<T extends Node>(
  nodes: T[],
  from: ReadonlyMap<string, Point>,
  to: ReadonlyMap<string, Point>,
  t: number,
): T[] {
  return nodes.map((node) => {
    const a = from.get(node.id);
    const b = to.get(node.id);
    if (!a || !b) return node;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    if (x === node.position.x && y === node.position.y) return node;
    return { ...node, position: { x, y } };
  });
}
