'use client';

import { createContext, use, type ComponentProps } from 'react';

/** The views drawn from the whole tree, so switching between them needs no new data. */
export const TREE_CHARTS = ['tree', 'fan', 'unconfirmed', 'unconfirmed-graph'] as const;
export type TreeChart = (typeof TREE_CHARTS)[number];

/** Unconfirmed people as a list and as a graph share one tab. */
export const isUnconfirmedChart = (tab: string | null) => tab === 'unconfirmed' || tab === 'unconfirmed-graph';

/** The views the tree page switches between. */
export type TreeTab = TreeChart | 'list';

/**
 * Transition type added to every view switch. The panes only animate
 * their enter and exit for transitions that carry it, so filter changes,
 * refreshes and Suspense reveals keep swapping content in place.
 */
export const TREE_VIEW_TRANSITION = 'tree-view';

/**
 * The tab the user just picked while its view is still loading, or null.
 * The view toggles read it so the selection moves on click instead of
 * after the server answers.
 */
export const TreePendingTabContext = createContext<TreeTab | null>(null);

// ── Code-split views ─────────────────────────────────────────────────
// The canvas and the table load on demand. next/dynamic shows its loading
// state on the first render even when the chunk is already in memory, so
// the first switch to a view crossfaded into a skeleton. Here each chunk is
// one cached promise that records its own result: once loaded, use() reads
// it synchronously and the view renders in the switch's first frame.

type TrackedPromise<T> = Promise<T> & { status?: 'fulfilled'; value?: T };

function tracked<T>(load: () => Promise<T>, onFail: () => void): Promise<T> {
  const promise: TrackedPromise<T> = load().then(
    (value) => {
      promise.status = 'fulfilled';
      promise.value = value;
      return value;
    },
    (error: unknown) => {
      onFail(); // let the next render retry a failed chunk load
      throw error;
    },
  );
  return promise;
}

type TreeCanvasModule = typeof import('./tree-canvas');
type TreeTableModule = typeof import('./tree-table');

let canvasChunk: Promise<TreeCanvasModule> | null = null;
let tableChunk: Promise<TreeTableModule> | null = null;

function loadTreeCanvas() {
  canvasChunk ??= tracked(
    () => import('./tree-canvas'),
    () => (canvasChunk = null),
  );
  return canvasChunk;
}

function loadTreeTable() {
  tableChunk ??= tracked(
    () => import('./tree-table'),
    () => (tableChunk = null),
  );
  return tableChunk;
}

/** Loads a view's code ahead of the first switch to it. */
export function preloadTreeView(tab: TreeTab) {
  if (tab === 'list') void loadTreeTable().catch(() => {});
  else if (tab === 'tree' || tab === 'unconfirmed-graph') void loadTreeCanvas().catch(() => {});
}

/** Client-only: render inside a Suspense boundary with a skeleton. */
export function LazyTreeCanvas(props: ComponentProps<TreeCanvasModule['TreeCanvas']>) {
  const canvas = use(loadTreeCanvas());
  return <canvas.TreeCanvas {...props} />;
}

/** Client-only: render inside a Suspense boundary with a skeleton. */
export function LazyTreeTable(props: ComponentProps<TreeTableModule['TreeTable']>) {
  const table = use(loadTreeTable());
  return <table.TreeTable {...props} />;
}
