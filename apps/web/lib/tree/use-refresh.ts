'use client';

import { useCallback, useEffect, useReducer, useTransition } from 'react';
import { useRouter } from 'next/navigation';

const NUDGE_MS = 250;

/**
 * `router.refresh()` whose result shows up promptly.
 *
 * Now and then React receives the refreshed page but does not put it on screen
 * until something else renders. After adding a parent, about one refresh in
 * eight waited 4 s, until the toast went away. A render while the refresh is
 * pending makes React finish it; normally it is done before the first nudge.
 */
export function useRefresh(): () => void {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [, nudge] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(nudge, NUDGE_MS);
    return () => clearInterval(timer);
  }, [pending]);

  return useCallback(() => startTransition(() => router.refresh()), [router]);
}
