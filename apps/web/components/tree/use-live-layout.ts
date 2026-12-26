'use client';

import { useCallback, useMemo, useRef } from 'react';
import type { Node } from '@xyflow/react';
import type { Point } from '@/lib/tree/tween-positions';
import type { HeldCards } from '@/lib/live/held-cards';
import { wasCreatedHere } from '@/lib/live/tab';
import { useLiveChanges, useLiveEnabled } from './live-updates';
import { useLatest } from './use-node-tween';
import type { LayoutSaver } from './use-layout-saver';
import { parseLayoutData, type CardColors, type LayoutDataV2 } from './tree-utils';

const same = (a: Point | undefined, b: Point | undefined) => a?.x === b?.x && a?.y === b?.y;

/** What to change on the canvas to match the saved layout. */
export interface LayoutUpdate {
  /** Cards to move. */
  positions: Map<string, Point>;
  /** Present when the fan changed; null when the layout is rows again. */
  fan?: LayoutDataV2['fan'] | null;
  nodeStyle?: LayoutDataV2['nodeStyle'];
  /** All card colours. Nobody has colours of their own, so these replace what is shown. */
  colors?: CardColors;
}

/**
 * Which cards differ from the layout as saved now. Someone who saves their
 * moves should see exactly what is saved. A viewer may have moved cards on
 * their own screen, so they only get what has changed since `before`.
 */
export function layoutUpdate({ nodes, before, now, saves, unsaved }: {
  nodes: readonly Node[];
  before: LayoutDataV2;
  now: LayoutDataV2;
  saves: boolean;
  /** Cards on the move: not saved yet, or in someone else's hand. */
  unsaved: ReadonlySet<string>;
}): LayoutUpdate {
  const positions = new Map<string, Point>();
  for (const node of nodes) {
    const at = now.positions[node.id];
    // Never pull a card out of the user's hand; dropping it saves it anyway.
    if (!at || node.type !== 'person' || node.dragging || unsaved.has(node.id)) continue;
    if (same(node.position, at) || (!saves && same(before.positions[node.id], at))) continue;
    positions.set(node.id, at);
  }
  const fanChanged = JSON.stringify(before.fan ?? null) !== JSON.stringify(now.fan ?? null);
  return {
    positions,
    ...(saves || fanChanged ? { fan: now.fan ?? null } : {}),
    ...(now.nodeStyle && (saves || now.nodeStyle !== before.nodeStyle) ? { nodeStyle: now.nodeStyle } : {}),
    colors: now.colors ?? {},
  };
}

/**
 * Keeps the open layout in step with what others save to it, and decides who
 * saves the place of people new to the canvas.
 */
export function useLiveLayout({ layoutId, initial, enabled, saves, saver, held, getNodes, onUpdate, onDeleted }: {
  layoutId: string | null;
  /** The layout as the page loaded it, as stored. */
  initial: string | null;
  /** False on phones, which lay the tree out themselves and take only the colours. */
  enabled: boolean;
  /** Whether this user's moves are saved. */
  saves: boolean;
  saver: LayoutSaver;
  /** Cards other people are dragging. */
  held: HeldCards;
  getNodes: () => Node[];
  onUpdate: (update: LayoutUpdate) => void;
  /** Someone deleted the open layout. */
  onDeleted: () => void;
}) {
  const live = useLiveEnabled();
  const getOptions = useLatest({ layoutId, enabled, saves, onUpdate, onDeleted });
  /** The layout as last read from the server. */
  const known = useRef<LayoutDataV2 | null>(null);
  if (known.current === null) known.current = initial && enabled ? parseLayoutData(initial) : { positions: {} };
  /**
   * People this canvas placed without saving, because someone else added them.
   * Adding a relative takes two steps, person then link, so at first they may
   * be here without their family. They are placed again with every update
   * until their saved place arrives.
   */
  const provisional = useRef<Set<string>>(new Set());

  const running = useRef(false);
  const again = useRef(false);
  const sync = useCallback(async () => {
    again.current = true;
    if (running.current) return;
    running.current = true;
    try {
      while (again.current) {
        again.current = false;
        // Own moves go first; what comes back then includes them.
        await saver.settled();
        const { layoutId: id } = getOptions();
        if (!id) continue;
        const version = saver.version();
        const res = await fetch(`/api/layouts/${id}`, { cache: 'no-store' });
        const row = res.ok ? ((await res.json()) as { layoutData: string }) : null;
        const options = getOptions();
        if (options.layoutId !== id || saver.version() !== version) {
          again.current = true;
          continue;
        }
        if (res.status === 404) options.onDeleted();
        if (!row) continue;
        const now = parseLayoutData(row.layoutData);
        if (!options.enabled) {
          options.onUpdate({ positions: new Map(), colors: now.colors ?? {} });
          continue;
        }
        const before = known.current ?? now;
        known.current = now;
        held.saved(before.positions, now.positions);
        const nodes = getNodes();
        const unsaved = new Set([...saver.unsaved(), ...held.ids()]);
        options.onUpdate(layoutUpdate({ nodes, before, now, saves: options.saves, unsaved }));
        // A card still on its way to the canvas gets its place in `arrived`.
        for (const n of nodes) if (now.positions[n.id]) provisional.current.delete(n.id);
      }
    } catch {
      // Offline or a broken answer. Reconnecting loads the layout again.
    } finally {
      running.current = false;
    }
  }, [saver, held, getOptions, getNodes]);

  useLiveChanges((changes) => {
    if (changes.some((c) => c.kind === 'layout' && !c.own && (!c.id || c.id === layoutId))) void sync();
  });

  /** This user opened another layout. */
  const opened = useCallback((layout: LayoutDataV2) => {
    known.current = layout;
    provisional.current.clear();
  }, []);

  /** Places to keep when new tree data arrives. */
  const settledPositions = useCallback((nodes: readonly Node[]): Map<string, Point> => {
    const kept = new Map<string, Point>(Object.entries(known.current?.positions ?? {}));
    for (const n of nodes) {
      if (n.type === 'person' && !provisional.current.has(n.id)) kept.set(n.id, n.position);
    }
    return kept;
  }, []);

  /** Of the people just placed, those whose place this canvas should save. */
  const placesToSave = useCallback((placed: Record<string, Point>): Record<string, Point> => {
    if (!live) return placed;
    const mine: Record<string, Point> = {};
    for (const [id, at] of Object.entries(placed)) {
      if (wasCreatedHere(id)) {
        mine[id] = at;
        provisional.current.delete(id);
      } else {
        provisional.current.add(id);
      }
    }
    return mine;
  }, [live]);

  /**
   * Cards reach the canvas a moment after they are placed. Those whose saved
   * place came in meanwhile move there now.
   */
  const arrived = useCallback((nodes: readonly Node[]) => {
    if (provisional.current.size === 0) return;
    const positions = new Map<string, Point>();
    for (const n of nodes) {
      const at = provisional.current.has(n.id) && !n.dragging ? known.current?.positions[n.id] : undefined;
      if (!at) continue;
      provisional.current.delete(n.id);
      if (!same(n.position, at)) positions.set(n.id, at);
    }
    if (positions.size > 0) getOptions().onUpdate({ positions });
  }, [getOptions]);

  /** The user put these cards somewhere, so they stay there. */
  const moved = useCallback((ids: Iterable<string>) => {
    for (const id of ids) provisional.current.delete(id);
  }, []);

  return useMemo(
    () => ({ opened, settledPositions, placesToSave, arrived, moved }),
    [opened, settledPositions, placesToSave, arrived, moved],
  );
}
