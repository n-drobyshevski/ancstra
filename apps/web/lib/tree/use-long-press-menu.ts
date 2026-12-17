'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Press-and-hold on touch opens the same menu as a right-click.
 *
 * iOS Safari never fires `contextmenu` from a long press, so on touch we
 * time the press ourselves and dispatch a synthetic `contextmenu` on the
 * pressed element; React Flow then calls its usual onNodeContextMenu /
 * onEdgeContextMenu. Android Chrome does fire a native one, so whichever
 * arrives first wins and the other is swallowed. The release that ends a
 * long press is swallowed too: the menu opens under the finger, and menu
 * items select on pointer-up, so letting it through would pick whichever
 * item the finger happens to be on (and a click would open the sheet).
 */
const HOLD_MS = 500;
const MOVE_TOLERANCE = 10;
const TARGET = '.react-flow__node, .react-flow__edge';

export function useLongPressMenu(ref: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const root = ref.current;
    if (!root || !enabled) return;

    let timer = 0;
    let start: { x: number; y: number } | null = null;
    // Set once a menu opened from this press; cleared on the next press.
    let opened = false;

    const cancel = () => {
      window.clearTimeout(timer);
      timer = 0;
      start = null;
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' || !e.isPrimary) return;
      cancel();
      opened = false;
      const el = (e.target as Element | null)?.closest(TARGET);
      if (!el) return;
      start = { x: e.clientX, y: e.clientY };
      const { clientX, clientY } = e;
      timer = window.setTimeout(() => {
        timer = 0;
        if (opened) return;
        opened = true;
        navigator.vibrate?.(10);
        el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY, button: 2 }));
      }, HOLD_MS);
    };

    const onMove = (e: PointerEvent) => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_TOLERANCE) cancel();
    };

    // A second finger (pinch) or the browser taking over the gesture.
    const onCancel = () => cancel();

    // Listened for on window, not the canvas: the menu is portalled to
    // <body>, and the finger is over it by the time it lifts.
    const swallowRelease = (e: Event) => {
      if (!opened) return;
      e.preventDefault();
      e.stopPropagation();
      // Cancelling touchend also stops the emulated mousedown/click that
      // would otherwise follow; the mousedown moves focus and closes the menu.
      if (e.type === 'touchend' || e.type === 'click') opened = false;
    };

    const onNativeMenu = (e: MouseEvent) => {
      if (!e.isTrusted) return; // ours
      if (opened) {
        // We already opened the menu for this press.
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (timer) {
        // Android got there first: let it through, drop our timer.
        cancel();
        opened = true;
      }
    };

    root.addEventListener('pointerdown', onDown, true);
    root.addEventListener('pointermove', onMove, true);
    root.addEventListener('pointerup', onCancel, true);
    window.addEventListener('pointerup', swallowRelease, true);
    window.addEventListener('touchend', swallowRelease, { capture: true, passive: false });
    window.addEventListener('click', swallowRelease, true);
    root.addEventListener('pointercancel', onCancel, true);
    root.addEventListener('contextmenu', onNativeMenu, true);
    return () => {
      cancel();
      root.removeEventListener('pointerdown', onDown, true);
      root.removeEventListener('pointermove', onMove, true);
      root.removeEventListener('pointerup', onCancel, true);
      window.removeEventListener('pointerup', swallowRelease, true);
      window.removeEventListener('touchend', swallowRelease, true);
      window.removeEventListener('click', swallowRelease, true);
      root.removeEventListener('pointercancel', onCancel, true);
      root.removeEventListener('contextmenu', onNativeMenu, true);
    };
  }, [ref, enabled]);
}
