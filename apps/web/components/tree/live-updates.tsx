'use client';

import { createContext, use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useExperimentalFeatures } from '@/hooks/use-experimental-features';
import { LiveConnection } from '@/lib/live/connection';
import type { ReceivedChange } from '@/lib/live/protocol';

type Listener = (changes: readonly ReceivedChange[]) => void;

const LiveContext = createContext<{ enabled: boolean; listen: (listener: Listener) => () => void } | null>(null);

/**
 * Hears about changes other people (or Claude) make to the family's tree
 * while the page is open. Does nothing unless the user has turned on the
 * `liveEditing` experimental feature.
 */
export function LiveUpdatesProvider({ cursor, children }: {
  /** `currentCursor` from just before the server read the page's data. */
  cursor: string;
  children: ReactNode;
}) {
  const enabled = useExperimentalFeatures().isEnabled('liveEditing');
  const [listeners] = useState(() => new Set<Listener>());
  const listen = useCallback((listener: Listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [listeners]);

  // The connection keeps its own place after this one, so a later render's
  // cursor doesn't matter.
  const [firstCursor] = useState(cursor);
  useEffect(() => {
    if (!enabled) return;
    // A tab in the background waits until someone looks at it again.
    const waiting = new Map<string, ReceivedChange>();
    const deliver = () => {
      if (document.hidden || waiting.size === 0) return;
      const changes = [...waiting.values()];
      waiting.clear();
      for (const listener of [...listeners]) listener(changes);
    };
    const connection = new LiveConnection(firstCursor, (changes) => {
      for (const change of changes) waiting.set(JSON.stringify(change), change);
      deliver();
    });
    connection.start();
    document.addEventListener('visibilitychange', deliver);
    return () => {
      document.removeEventListener('visibilitychange', deliver);
      connection.stop();
    };
  }, [enabled, firstCursor, listeners]);

  const value = useMemo(() => ({ enabled, listen }), [enabled, listen]);
  return <LiveContext value={value}>{children}</LiveContext>;
}

/** Whether this page hears about other people's changes. */
export function useLiveEnabled(): boolean {
  return use(LiveContext)?.enabled ?? false;
}

/** Runs `listener` with what changed elsewhere. Outside the provider it never runs. */
export function useLiveChanges(listener: Listener): void {
  const listen = use(LiveContext)?.listen;
  const latest = useRef(listener);
  useLayoutEffect(() => {
    latest.current = listener;
  });
  useEffect(() => listen?.((changes) => latest.current(changes)), [listen]);
}
