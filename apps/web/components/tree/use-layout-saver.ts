'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { LayoutSaveQueue, type LayoutChange } from '@/lib/tree/layout-save-queue';
import type { Point } from '@/lib/tree/tween-positions';
import { useLatest } from './use-node-tween';

/**
 * Saves changes to the open tree layout (see LayoutSaveQueue). Does nothing
 * while no layout is open or `enabled` is false: phones lay the tree out on
 * every load, and viewers may move cards on their own screen only.
 *
 * `onMovesFailed` runs when dragged cards could not be saved.
 */
export function useLayoutSaver({ layoutId, enabled, onMovesFailed }: {
  layoutId: string | null;
  enabled: boolean;
  onMovesFailed: () => void;
}) {
  const getTarget = useLatest(enabled ? layoutId : null);
  const getOnMovesFailed = useLatest(onMovesFailed);
  const [queue] = useState(() => new LayoutSaveQueue(() => getOnMovesFailed()()));

  // Don't lose the last drag when the page closes, or when the user goes
  // somewhere else in the app. `beforeunload` comes first and its requests
  // arrive more reliably; phones and some closes only send `pagehide`.
  useEffect(() => {
    const flush = () => queue.flush();
    const leave = () => queue.leave();
    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [queue]);

  const move = useCallback((positions: Record<string, Point>) => {
    const id = getTarget();
    if (id && Object.keys(positions).length > 0) queue.move(id, positions);
  }, [queue, getTarget]);

  const fill = useCallback((positions: Record<string, Point>) => {
    const id = getTarget();
    if (id && Object.keys(positions).length > 0) void queue.fill(id, positions);
  }, [queue, getTarget]);

  /** Resolves to false when the save failed, true when it worked or there was nothing to save to. */
  const save = useCallback((change: LayoutChange): Promise<boolean> => {
    const id = getTarget();
    return id ? queue.save(id, change) : Promise.resolve(true);
  }, [queue, getTarget]);

  /** Card colours. Phones save these too: unlike positions, they mean the same there. */
  const saveColors = useCallback(
    (id: string, colors: NonNullable<LayoutChange['colors']>) => queue.save(id, { colors }),
    [queue],
  );

  /** Sends waiting drags now, before switching to another layout. */
  const flush = useCallback(() => queue.flush(), [queue]);

  const settled = useCallback(() => queue.settled(), [queue]);
  const version = useCallback(() => queue.version(), [queue]);
  const unsaved = useCallback(() => queue.unsaved(), [queue]);

  return useMemo(
    () => ({ move, fill, save, saveColors, flush, settled, version, unsaved }),
    [move, fill, save, saveColors, flush, settled, version, unsaved],
  );
}
export type LayoutSaver = ReturnType<typeof useLayoutSaver>;
