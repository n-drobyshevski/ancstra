'use client';

import * as React from 'react';

/**
 * Crossfades between two versions of one area when `swapKey` changes inside
 * a transition (a route navigation, a startTransition). The page around it
 * stays still; only this area fades from the old content to the new.
 *
 * Uses React 19.3's <ViewTransition>; Next 16.3+ runs route navigations as
 * view transitions with no config. Where React has no ViewTransition (an
 * older React in a stale local install) or the browser has no View
 * Transitions API, content swaps instantly as before.
 * The timing lives in globals.css under `::view-transition-*(.view-swap)`.
 */
const ReactViewTransition = (React as { ViewTransition?: React.ExoticComponent<Record<string, unknown>> })
  .ViewTransition;

export function ViewSwap({
  name,
  swapKey,
  children,
}: {
  /** Unique on the page: the browser drops a transition with duplicate names. */
  name: string;
  swapKey: string;
  children: React.ReactNode;
}) {
  if (!ReactViewTransition) return <React.Fragment key={swapKey}>{children}</React.Fragment>;
  return (
    <ReactViewTransition key={swapKey} name={name} share="view-swap" enter="view-swap" exit="view-swap" default="none">
      {children}
    </ReactViewTransition>
  );
}
