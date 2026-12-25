import type { Edge } from '@xyflow/react';

const STORAGE_KEY = 'ancstra-unfinished-deletes';
/** Older entries are dropped: the relationship may have been re-added since. */
const MAX_AGE_MS = 60_000;

interface UnfinishedDelete {
  edge: Edge;
  /** The canvas it was deleted on; desktop and mobile are mounted together. */
  canvas: string;
  at: number;
}

function read(): UnfinishedDelete[] {
  try {
    const all: UnfinishedDelete[] = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]');
    return all.filter((d) => Date.now() - d.at < MAX_AGE_MS);
  } catch {
    return [];
  }
}

function write(deletes: UnfinishedDelete[]) {
  try {
    if (deletes.length === 0) sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, JSON.stringify(deletes));
  } catch {
    // Storage blocked: a reload inside the undo window can lose the delete.
  }
}

/**
 * Relationship deletes the server has not confirmed yet. They wait out an undo
 * window first, and a request sent while the page is closing often never
 * arrives, so they are kept here for the next page load to finish.
 */
export const unfinishedDeletes = {
  add(edge: Edge, canvas: string) {
    write([...read().filter((d) => d.edge.id !== edge.id), { edge, canvas, at: Date.now() }]);
  },
  remove(edgeId: string) {
    write(read().filter((d) => d.edge.id !== edgeId));
  },
  list(canvas: string): Edge[] {
    return read().filter((d) => d.canvas === canvas).map((d) => d.edge);
  },
};
