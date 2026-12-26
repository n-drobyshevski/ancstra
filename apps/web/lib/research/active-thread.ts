'use client';

import { useEffect, useSyncExternalStore } from 'react';
import type { ThreadStatus } from '@ancstra/research';

export interface ActiveThread {
  id: string;
  title: string;
  status: ThreadStatus;
  summary: string | null;
  eventCount?: number;
  updatedAt: string;
}

interface State {
  thread: ActiveThread | null;
  loading: boolean;
}

// One copy for the page: the bar, the tree and a thread's own page all show
// the current thread and must change together.
const INITIAL: State = { thread: null, loading: true };
let state = INITIAL;
let request: Promise<void> | null = null;
const listeners = new Set<() => void>();

function update(next: State) {
  state = next;
  for (const notify of listeners) notify();
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    // Nobody is showing it: read it again next time, the family may have changed.
    if (listeners.size === 0) {
      state = INITIAL;
      request = null;
    }
  };
};

/** Read the current thread again, for example after its title or status changed. */
export function reloadActiveThread(): Promise<void> {
  const mine = fetch('/api/research/threads/active')
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((data) => { if (request === mine) update({ thread: data?.thread ?? null, loading: false }); });
  request = mine;
  return mine;
}

async function setActive(threadId: string | null): Promise<void> {
  const res = await fetch('/api/research/threads/active', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ threadId }),
  });
  if (!res.ok) throw new Error(`Failed to set active thread: ${res.status}`);
  const data = (await res.json()) as { thread: ActiveThread | null };
  request = null;
  update({ thread: data.thread, loading: false });
}

/**
 * The research thread the user is working on in this family. It is kept in an
 * httpOnly cookie; decisions made anywhere are logged to it.
 */
export function useActiveThread() {
  const { thread, loading } = useSyncExternalStore(subscribe, () => state, () => INITIAL);
  useEffect(() => {
    if (state.loading && !request) void reloadActiveThread();
  }, []);
  return { thread, loading, setActive };
}
