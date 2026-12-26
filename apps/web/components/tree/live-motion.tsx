'use client';

import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import {
  getViewportForBounds, useOnViewportChange, useReactFlow, useStore, useStoreApi, ViewportPortal, type Viewport,
} from '@xyflow/react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { MotionClient } from '@/lib/live/motion-client';
import type { XY } from '@/lib/live/protocol';
import { approach, prefersStill, towards } from '@/lib/live/smooth';
import { useFollowed, useMotion, useOnlinePeople } from './live-updates';
import { presenceColor } from './presence-marks';

/** A pointer that hasn't moved for this long was probably left there. */
const CURSOR_FADES_AFTER_MS = 20_000;
const NO_TABS: readonly number[] = [];
const round = (n: number) => Math.round(n * 10) / 10;

/** The next step of the way from one view to another, for a canvas of this size. */
function viewBetween(from: Viewport, to: Viewport, share: number, width: number, height: number): Viewport {
  const centre = (v: Viewport) => ({ x: (width / 2 - v.x) / v.zoom, y: (height / 2 - v.y) / v.zoom });
  // Moving the centre and the zoom apart keeps what is in the middle in the middle.
  const [a, b] = [centre(from), centre(to)];
  const zoom = from.zoom * (to.zoom / from.zoom) ** share;
  const next = {
    x: width / 2 - (a.x + (b.x - a.x) * share) * zoom,
    y: height / 2 - (a.y + (b.y - a.y) * share) * zoom,
    zoom,
  };
  const near = Math.abs(to.x - next.x) < 0.5 && Math.abs(to.y - next.y) < 0.5 && Math.abs(to.zoom / zoom - 1) < 0.001;
  return near ? to : next;
}

/**
 * Inside the canvas: shows where the others point, follows someone's view, and
 * tells the others what this canvas shows.
 */
export function LiveMotion({ layoutId, canvas }: {
  layoutId: string | null;
  /** The element people point at. */
  canvas: RefObject<HTMLElement | null>;
}) {
  const motion = useMotion();
  return motion ? <Live motion={motion} layoutId={layoutId} canvas={canvas} /> : null;
}

function Live({ motion, layoutId, canvas }: { motion: MotionClient; layoutId: string | null; canvas: RefObject<HTMLElement | null> }) {
  const t = useTranslations('tree.live');
  const flow = useReactFlow();
  const store = useStoreApi();
  const followed = useFollowed();
  const cursors = useSyncExternalStore(motion.subscribe, () => motion.cursorsOn(layoutId), () => NO_TABS);
  /** True while this component moves the view, as opposed to the user. */
  const steering = useRef(false);

  // Tell the others where the pointer is and what is in view.
  const pointer = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const box = canvas.current;
    if (!box) return;
    const close = motion.open(() => {
      const { width, height, transform: [x, y, zoom] } = store.getState();
      const at = pointer.current && !document.hidden ? flow.screenToFlowPosition(pointer.current) : null;
      return {
        layoutId,
        cursor: layoutId && at ? [round(at.x), round(at.y)] : null,
        view: layoutId && width > 0 && height > 0
          ? [round(-x / zoom), round(-y / zoom), round(width / zoom), round(height / zoom)]
          : null,
      };
    });
    const move = (e: PointerEvent) => {
      // A finger only touches; it doesn't point.
      pointer.current = e.pointerType === 'touch' ? null : { x: e.clientX, y: e.clientY };
      motion.changed();
    };
    const leave = () => {
      pointer.current = null;
      motion.changed();
    };
    const changed = () => motion.changed();
    // Capture: dragging a card or the canvas must not hide the movement.
    box.addEventListener('pointermove', move, { capture: true, passive: true });
    box.addEventListener('pointerleave', leave);
    document.addEventListener('visibilitychange', changed);
    return () => {
      box.removeEventListener('pointermove', move, { capture: true });
      box.removeEventListener('pointerleave', leave);
      document.removeEventListener('visibilitychange', changed);
      close();
    };
  }, [motion, layoutId, canvas, flow, store]);
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  useEffect(() => motion.changed(), [motion, width, height]);

  useOnViewportChange({
    // Any other move of the view, also one from a shortcut or a search, is the user's own.
    onStart: () => {
      if (!steering.current) motion.stopFollowing();
    },
    onChange: () => motion.changed(),
  });

  // Follow: show everything the other person sees, however this window is shaped.
  useEffect(() => {
    if (!followed) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const view = motion.viewOf(followed.userId, layoutId);
      if (!view) {
        motion.stopFollowing();
        toast.info(t('followEnded', { name: followed.name }), { id: 'tree-follow' });
        return;
      }
      const s = store.getState();
      const [x, y, w, h] = view;
      const target = getViewportForBounds({ x, y, width: w, height: h }, s.width, s.height, s.minZoom, s.maxZoom, 0);
      const current = flow.getViewport();
      const next = viewBetween(current, target, prefersStill() ? 1 : approach(now - last), s.width, s.height);
      last = now;
      if (next.x !== current.x || next.y !== current.y || next.zoom !== current.zoom) {
        steering.current = true;
        void flow.setViewport(next);
        steering.current = false;
      }
      frame = requestAnimationFrame(step);
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (e.target instanceof HTMLElement && e.target.matches('input, textarea, [contenteditable]')) return;
      // Only this: the same key also closes the open person.
      e.preventDefault();
      motion.stopFollowing();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKey);
    };
  }, [followed, motion, layoutId, flow, store, t]);

  return (
    <>
      <ViewportPortal>
        {cursors.map((tab) => <Cursor key={tab} motion={motion} tab={tab} />)}
      </ViewportPortal>
      {followed && (
        <div
          className="pointer-events-none absolute inset-0 z-[6] flex items-start justify-center border-[3px]"
          style={{ borderColor: presenceColor(followed.color) }}
        >
          <div
            className="pointer-events-auto flex max-w-[60%] items-center gap-2 rounded-b-md py-1 pl-3 pr-1 text-xs font-medium text-(--presence-foreground)"
            style={{ backgroundColor: presenceColor(followed.color) }}
          >
            <span role="status" className="truncate">{t('following', { name: followed.name })}</span>
            <button
              type="button"
              onClick={motion.stopFollowing}
              aria-label={t('unfollowPerson', { name: followed.name })}
              className="shrink-0 rounded-sm border border-current px-2 py-0.5 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-current"
            >
              {t('unfollow')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** Someone's pointer. It moves without React, up to once a frame. */
function Cursor({ motion, tab }: { motion: MotionClient; tab: number }) {
  const place = useRef<HTMLDivElement>(null);
  const zoom = useStore((s) => s.transform[2]);
  const person = useOnlinePeople().find((p) => p.userId === motion.userOf(tab));

  useEffect(() => {
    let at: XY | null = null;
    let goal: XY | null = null;
    let frame = 0;
    let last = 0;
    let fade: ReturnType<typeof setTimeout> | undefined;
    const draw = () => {
      if (at && place.current) place.current.style.transform = `translate(${at[0]}px, ${at[1]}px)`;
    };
    const step = (now: number) => {
      frame = 0;
      if (!at || !goal) return;
      const share = approach(now - last);
      last = now;
      at = [towards(at[0], goal[0], share), towards(at[1], goal[1], share)];
      draw();
      if (at[0] !== goal[0] || at[1] !== goal[1]) frame = requestAnimationFrame(step);
    };
    const update = () => {
      const now = motion.cursorOf(tab);
      if (!now || (goal && now[0] === goal[0] && now[1] === goal[1])) return;
      goal = now;
      if (place.current) place.current.style.opacity = '1';
      clearTimeout(fade);
      fade = setTimeout(() => {
        if (place.current) place.current.style.opacity = '0';
      }, CURSOR_FADES_AFTER_MS);
      if (!at || prefersStill()) {
        at = goal;
        draw();
      } else if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(step);
      }
    };
    update();
    const unsubscribe = motion.subscribe(update);
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      clearTimeout(fade);
    };
  }, [motion, tab]);

  const color = presenceColor(person?.color ?? 0);
  return (
    <div
      ref={place}
      data-no-export
      aria-hidden
      // Above the cards; React Flow raises a selected one by 1000.
      className="pointer-events-none absolute left-0 top-0 z-[3000] transition-opacity duration-300"
      style={{ visibility: person ? 'visible' : 'hidden' }}
    >
      {/* The same size at any zoom. */}
      <div className="origin-top-left" style={{ transform: `scale(${1 / zoom})` }}>
        <svg width="16" height="20" viewBox="0 0 16 20" className="block">
          <path d="M1.5 1.5v14.2l3.9-3.5 2.6 5.9 2.7-1.2-2.6-5.8 5.4-.4z" fill={color} stroke="var(--presence-foreground)" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
        <span
          className="absolute left-3 top-4 max-w-40 truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-tight text-(--presence-foreground)"
          style={{ backgroundColor: color }}
        >
          {person?.name}
        </span>
      </div>
    </div>
  );
}
