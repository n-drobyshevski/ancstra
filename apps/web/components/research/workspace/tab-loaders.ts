import type { WorkspaceView } from './workspace-tabs';

/**
 * Code for each research tab except Record, which ships with the page.
 * The shell renders them through next/dynamic, and the tab bar calls
 * `preloadWorkspaceView` when a tab is pressed, so the download starts
 * alongside the server round trip for `?view=` instead of after it.
 * A module that is already loaded resolves immediately.
 */
export const workspaceTabLoaders = {
  board: () => import('../records/sources-tab').then((m) => m.SourcesTab),
  conflicts: () => import('../conflicts/conflicts-tab').then((m) => m.ConflictsTab),
  timeline: () => import('../timeline/timeline-tab').then((m) => m.TimelineTab),
  hints: () => import('../hints/hints-panel').then((m) => m.HintsPanel),
  matrix: () => import('../matrix/matrix-tab').then((m) => m.MatrixTab),
  canvas: () => import('../canvas/canvas-tab').then((m) => m.CanvasTab),
  proof: () => import('../proof/proof-tab').then((m) => m.ProofTab),
  factsheets: () => import('../factsheets/factsheets-tab').then((m) => m.FactsheetsTab),
  biography: () => import('../biography/biography-tab').then((m) => m.ResearchBiographyTab),
  'research-log': () =>
    import('./research-log/research-log-section').then((m) => m.ResearchLogSection),
} satisfies Record<Exclude<WorkspaceView, 'record'>, unknown>;

export function preloadWorkspaceView(view: WorkspaceView): void {
  if (view === 'record') return;
  // A failed preload is retried by next/dynamic when the tab renders.
  workspaceTabLoaders[view]().catch(() => {});
}
