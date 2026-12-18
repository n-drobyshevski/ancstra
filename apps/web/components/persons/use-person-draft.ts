'use client';

import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { readActiveFamilyHint } from '@/lib/auth/active-family-hint-cookie';

/**
 * Keeps an unsaved new-person form in localStorage so it survives a back
 * swipe, a tap on a duplicate's "Open" link, or the phone killing the tab.
 * localStorage rather than sessionStorage because mobile browsers discard
 * background tabs, and a session-scoped draft dies with them.
 *
 * Drafts are keyed by family and relation context, so a draft started for
 * "father of X" never fills in a plain "Add person" form or another family.
 */

const VERSION = 1;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const SAVE_DELAY_MS = 400;

interface Stored<T> {
  v: number;
  savedAt: number;
  data: T;
}

export function draftKey(familyId: string | null, relation: string | null, ofPersonId: string | null): string {
  return `ancstra:person-draft:v${VERSION}:${familyId ?? '-'}:${relation ?? '-'}:${ofPersonId ?? '-'}`;
}

function read<T>(key: string): Stored<T> | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored<T>;
    if (parsed.v !== VERSION || Date.now() - parsed.savedAt > MAX_AGE_MS) {
      window.localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

interface UsePersonDraftOptions<T> {
  enabled: boolean;
  relation: string | null;
  ofPersonId: string | null;
  data: T;
  /** False while the form holds nothing worth keeping. */
  isDirty: boolean;
  onRestore: (data: T) => void;
}

export function usePersonDraft<T>({ enabled, relation, ofPersonId, data, isDirty, onRestore }: UsePersonDraftOptions<T>) {
  const [key, setKey] = useState<string | null>(null);
  // When the shown draft was saved, and when it was restored (the "now" for
  // a relative time like "5 minutes ago").
  const [restored, setRestored] = useState<{ savedAt: number; now: number } | null>(null);
  // Set once the form is submitted, so a pending autosave cannot bring the
  // draft back after it was cleared.
  const frozen = useRef(false);
  const restore = useEffectEvent(onRestore);

  // Restore after mount: localStorage and the family cookie are client-only,
  // so this has to sync external state into React once, after hydration.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!enabled) return;
    const k = draftKey(readActiveFamilyHint(document.cookie), relation, ofPersonId);
    setKey(k);
    const stored = read<T>(k);
    if (stored) {
      restore(stored.data);
      setRestored({ savedAt: stored.savedAt, now: Date.now() });
    }
  }, [enabled, relation, ofPersonId]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (!key || frozen.current) return;
    const timer = setTimeout(() => {
      if (frozen.current) return;
      try {
        if (isDirty) {
          const stored: Stored<T> = { v: VERSION, savedAt: Date.now(), data };
          window.localStorage.setItem(key, JSON.stringify(stored));
        } else {
          window.localStorage.removeItem(key);
        }
      } catch {
        // Storage full or blocked (private mode): drafts are best effort.
      }
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [key, data, isDirty]);

  /** Forget the draft for good (saved or discarded). */
  const clear = useCallback(() => {
    frozen.current = true;
    setRestored(null);
    if (!key) return;
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }, [key]);

  /**
   * Start drafting again: after a failed save (write the current data back),
   * or after a discard (write=false; the next autosave sees an empty form).
   */
  const resume = useCallback((write = true) => {
    frozen.current = false;
    if (!key || !write) return;
    try {
      window.localStorage.setItem(key, JSON.stringify({ v: VERSION, savedAt: Date.now(), data }));
    } catch {
      /* ignore */
    }
  }, [key, data]);

  return { restored, clear, resume, dismissNotice: () => setRestored(null) };
}
