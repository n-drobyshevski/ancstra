'use client';

import { useCallback, useEffect, useRef, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { personDetailCache } from '@/lib/tree/person-detail-cache';
import { trpc } from '@/lib/trpc/client';
import { useLiveChanges } from './live-updates';

/**
 * Loads the tree again when someone else changes it. One load at a time: a
 * change that arrives during a load starts one more after it, however many
 * there were.
 *
 * Returns whether such a load has started since the last call, to tell what
 * others did from what this user did.
 */
export function useLiveTree(): () => boolean {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  const again = useRef(false);
  const loadingRef = useRef(false);
  const fromOthers = useRef(false);

  const load = useCallback(() => {
    fromOthers.current = true;
    if (loadingRef.current) {
      again.current = true;
      return;
    }
    loadingRef.current = true;
    startLoading(() => router.refresh());
  }, [router]);

  useEffect(() => {
    loadingRef.current = loading;
    if (loading || !again.current) return;
    again.current = false;
    load();
  }, [loading, load]);

  const utils = trpc.useUtils();
  useLiveChanges((changes) => {
    // A merge or an undo moves photos too, and viewers see none of living people.
    if (changes.some((c) => c.kind === 'photos' || c.kind === 'tree')) void utils.photos.invalidate();
    const tree = changes.filter((c) => c.kind === 'tree');
    if (tree.length === 0) return;
    // An edit to one person shows in their relatives' details too.
    personDetailCache.invalidateAll();
    if (tree.some((c) => !c.own)) load();
  });

  return useCallback(() => {
    const was = fromOthers.current;
    fromOthers.current = false;
    return was;
  }, []);
}
