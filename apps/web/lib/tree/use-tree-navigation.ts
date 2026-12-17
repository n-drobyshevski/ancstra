'use client';

import { useCallback, useState } from 'react';
import { useClientHydratedState } from '@/hooks/use-client-hydrated-state';
import { readHomePerson, writeHomePerson } from './view-prefs-storage';

const TRAIL_MAX = 6;

/** Append `id` to a visit trail: no repeat of the last entry, oldest dropped. */
export function pushTrail(trail: readonly string[], id: string, max = TRAIL_MAX): string[] {
  if (trail[trail.length - 1] === id) return [...trail];
  const next = [...trail.filter((x) => x !== id), id];
  return next.slice(-max);
}

export interface TreeNavigation {
  /** Home person id, or null when unset or not in this tree. */
  homePersonId: string | null;
  setHomePerson: (id: string | null) => void;
  /** People jumped to this session, oldest first. */
  trail: string[];
  recordVisit: (id: string) => void;
}

/**
 * "Where am I" state for the canvas: a persisted home person and a
 * session-only trail of the people the user has jumped to.
 */
export function useTreeNavigation(personIds: ReadonlySet<string>): TreeNavigation {
  // localStorage is read after hydration so server and client render alike.
  const [storedHome, setStoredHome] = useClientHydratedState<string | null>(null, readHomePerson);
  const [trail, setTrail] = useState<string[]>([]);

  const setHomePerson = useCallback((id: string | null) => {
    writeHomePerson(id);
    setStoredHome(id);
  }, [setStoredHome]);

  const recordVisit = useCallback((id: string) => {
    setTrail((t) => pushTrail(t, id));
  }, []);

  const homePersonId = storedHome && personIds.has(storedHome) ? storedHome : null;
  const liveTrail = trail.filter((id) => personIds.has(id));

  return { homePersonId, setHomePerson, trail: liveTrail, recordVisit };
}
