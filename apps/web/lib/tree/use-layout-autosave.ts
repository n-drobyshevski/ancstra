'use client';

import { useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';

/** Just long enough for React to commit the move. A request sent while the page
 *  is closing often never arrives, so don't leave a longer unsaved window. */
const SAVE_DELAY_MS = 150;
/** Browsers reject `keepalive` requests with a body over 64 KiB. */
const KEEPALIVE_MAX_CHARS = 60_000;

export interface SavedLayout {
  id: string;
  name: string;
  updatedAt: string;
}

interface LayoutAutosaveOptions {
  /** Layout being edited. `null` saves to the family's default layout,
   *  creating it if there is none. */
  layoutId: string | null;
  canSave: boolean;
  /** Read at send time, so a save always carries the latest positions. */
  getLayoutData: () => string;
  onSaved: (layout: SavedLayout) => void;
}

/**
 * Persists node positions shortly after they change, and immediately when the
 * user leaves the page. Saves run one at a time, so an older snapshot cannot
 * overwrite a newer one and a first save cannot create two layouts.
 */
export function useLayoutAutosave({
  layoutId,
  canSave,
  getLayoutData,
  onSaved,
}: LayoutAutosaveOptions) {
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const dirtyRef = useRef(false);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const layoutIdRef = useRef(layoutId);
  const optionsRef = useRef({ canSave, getLayoutData, onSaved });

  useEffect(() => { layoutIdRef.current = layoutId; }, [layoutId]);
  useEffect(() => { optionsRef.current = { canSave, getLayoutData, onSaved }; });

  const send = useCallback(async () => {
    if (!dirtyRef.current || !optionsRef.current.canSave) return;
    dirtyRef.current = false;
    const layoutData = optionsRef.current.getLayoutData();
    try {
      let id = layoutIdRef.current;
      if (!id) {
        const list: { layouts?: { id: string; isDefault: boolean }[] } =
          await fetch('/api/layouts').then((r) => r.json());
        id = list.layouts?.find((l) => l.isDefault)?.id ?? null;
      }
      const body = JSON.stringify(
        id ? { layoutData } : { name: 'Default', layoutData, isDefault: true },
      );
      const res = await fetch(id ? `/api/layouts/${id}` : '/api/layouts', {
        method: id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: body.length < KEEPALIVE_MAX_CHARS,
      });
      if (res.status === 404) layoutIdRef.current = null; // deleted elsewhere
      if (!res.ok) throw new Error(`Layout save failed: ${res.status}`);
      const saved: SavedLayout = await res.json();
      layoutIdRef.current = saved.id;
      optionsRef.current.onSaved(saved);
    } catch {
      // Stay dirty: the next move, or leaving the page, retries.
      dirtyRef.current = true;
      toast.error('Could not save the layout', { id: 'layout-save-error' });
    }
  }, []);

  /** Send unsaved positions now. Resolves once they are stored. */
  const flushSave = useCallback(() => {
    clearTimeout(timerRef.current);
    queueRef.current = queueRef.current.then(send);
    return queueRef.current;
  }, [send]);

  /** Call after node positions change. */
  const scheduleSave = useCallback(() => {
    dirtyRef.current = true;
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { void flushSave(); }, SAVE_DELAY_MS);
  }, [flushSave]);

  // The session (hence the permission) can resolve after the first change.
  useEffect(() => {
    if (canSave && dirtyRef.current) scheduleSave();
  }, [canSave, scheduleSave]);

  useEffect(() => {
    const onLeave = () => { void flushSave(); };
    window.addEventListener('pagehide', onLeave);
    return () => {
      window.removeEventListener('pagehide', onLeave);
      onLeave();
    };
  }, [flushSave]);

  return { scheduleSave, flushSave };
}
