'use client';

import { createContext, use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useExperimentalFeatures } from '@/hooks/use-experimental-features';
import { LiveConnection } from '@/lib/live/connection';
import { MotionClient, type Followed } from '@/lib/live/motion-client';
import { PresenceClient, type Visitor } from '@/lib/live/presence-client';
import { NOWHERE, type OnlinePerson, type Position, type ReceivedChange } from '@/lib/live/protocol';

type Listener = (changes: readonly ReceivedChange[]) => void;

const LiveContext = createContext<{
  enabled: boolean;
  listen: (listener: Listener) => () => void;
  presence: PresenceClient;
  motion: MotionClient;
} | null>(null);

/**
 * Hears about changes other people (or Claude) make to the family's tree
 * while the page is open, who else has it open, and what they are doing there.
 * Does nothing unless the user has turned on the `liveEditing` experimental
 * feature.
 */
export function LiveUpdatesProvider({ cursor, children }: {
  /** `currentCursor` from just before the server read the page's data. */
  cursor: string;
  children: ReactNode;
}) {
  const enabled = useExperimentalFeatures().isEnabled('liveEditing');
  const [listeners] = useState(() => new Set<Listener>());
  const [presence] = useState(() => new PresenceClient());
  const [motion] = useState(() => new MotionClient());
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
    const connection = new LiveConnection(firstCursor, {
      onChanges: (changes) => {
        for (const change of changes) waiting.set(JSON.stringify(change), change);
        deliver();
      },
      onPeople: (people) => {
        presence.show(people);
        motion.watchedBy(people.length);
      },
      onMotion: (message) => motion.show(message),
      onOpen: (hello) => {
        presence.opened();
        motion.opened(hello);
      },
      onLost: () => {
        presence.closed();
        motion.closed();
      },
    });
    connection.start();
    const leave = () => motion.leave();
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', deliver);
    return () => {
      document.removeEventListener('visibilitychange', deliver);
      window.removeEventListener('pagehide', leave);
      leave();
      connection.stop();
      presence.closed();
      motion.closed();
    };
  }, [enabled, firstCursor, listeners, presence, motion]);

  const value = useMemo(() => ({ enabled, listen, presence, motion }), [enabled, listen, presence, motion]);
  return <LiveContext value={value}>{children}</LiveContext>;
}

/** Whether this page hears about other people's changes. */
export function useLiveEnabled(): boolean {
  return use(LiveContext)?.enabled ?? false;
}

/** Pointers, views and drags of the others. Null when this page isn't live. */
export function useMotion(): MotionClient | null {
  const live = use(LiveContext);
  return live?.enabled ? live.motion : null;
}

/** Whose view this tab follows. */
export function useFollowed(): Followed | null {
  const motion = useMotion();
  return useSyncExternalStore(motion?.subscribe ?? nothingToWatch, motion?.followed ?? nobody, nobody);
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

const nothingToWatch = () => () => {};
const nobody = () => null;
const NOBODY: readonly OnlinePerson[] = [];
const NO_VISITORS: readonly Visitor[] = [];

/** Everyone else who has this tree open now. */
export function useOnlinePeople(): readonly OnlinePerson[] {
  const presence = use(LiveContext)?.presence;
  return useSyncExternalStore(presence?.subscribe ?? nothingToWatch, presence?.everyone ?? (() => NOBODY), () => NOBODY);
}

/** Who else has this person open. */
export function useVisitors(personId: string): readonly Visitor[] {
  const presence = use(LiveContext)?.presence;
  return useSyncExternalStore(
    presence?.subscribe ?? nothingToWatch,
    () => presence?.visitorsOf(personId) ?? NO_VISITORS,
    () => NO_VISITORS,
  );
}

/** Tells the others which person, or which field of them, this user has open. */
export function useAnnounce<K extends keyof Position>(key: K, value: Position[K]): void {
  const presence = use(LiveContext)?.presence;
  useEffect(() => {
    if (value === null) return;
    presence?.announce({ [key]: value });
    return () => presence?.announce({ [key]: NOWHERE[key] });
  }, [presence, key, value]);
}
