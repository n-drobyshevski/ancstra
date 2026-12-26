/**
 * Every write to a family's tree, layouts or groups ends here: it expires the
 * caches behind the tree page, then tells the family's open browsers.
 *
 * Don't expire 'tree-data', 'persons' or 'tree-layouts' anywhere else. A write
 * that does would not reach other people until they reload (see
 * __tests__/live/writes-are-announced.test.ts).
 *
 * Pass `request` when the tab that sent it shows the change by itself; its
 * `x-live-client` header then marks the change as its own.
 */
import { revalidateTag } from 'next/cache';
import { after } from 'next/server';
import { publish } from './bus';
import { LIVE_CLIENT_HEADER, type LiveChange } from './protocol';

function announce(familyId: string, change: LiveChange, request?: Request): void {
  const from = request?.headers.get(LIVE_CLIENT_HEADER) ?? null;
  const send = () => publish(familyId, change, from);
  try {
    // Next expires the tags when the handler returns. A browser told earlier
    // could fetch the old tree, and nothing would tell it again.
    after(send);
  } catch {
    // Not in a request (tests, scripts): there is no response to wait for.
    send();
  }
}

/** People, relationships, events or proposals changed. */
export function treeChanged(familyId: string, request?: Request): void {
  revalidateTag('tree-data', { expire: 0 });
  revalidateTag('persons', { expire: 0 });
  announce(familyId, { kind: 'tree' }, request);
}

/** Positions, fan or card size in one layout changed. */
export function layoutChanged(familyId: string, layoutId: string, request?: Request): void {
  revalidateTag('tree-layouts', { expire: 0 });
  announce(familyId, { kind: 'layout', id: layoutId }, request);
}

/** A layout was created, renamed, deleted or made the default. */
export function layoutListChanged(familyId: string, request?: Request): void {
  revalidateTag('tree-layouts', { expire: 0 });
  announce(familyId, { kind: 'layouts' }, request);
}

/** Tree groups are not cached on the server, so there is nothing to expire. */
export function groupsChanged(familyId: string): void {
  announce(familyId, { kind: 'groups' });
}

/** Photos are not cached on the server either. */
export function photosChanged(familyId: string): void {
  announce(familyId, { kind: 'photos' });
}
