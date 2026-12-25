/**
 * What the server tells open browsers when a family's data changes. A message
 * says only what kind of thing changed; the browser then fetches it again
 * through the usual routes, so permission checks stay in one place.
 */
export type LiveChange =
  /** People, relationships, events or proposals. */
  | { kind: 'tree' }
  /** Positions, fan or card size in one saved layout. Without an id: any layout. */
  | { kind: 'layout'; id?: string }
  /** The list of layouts: created, renamed, deleted, or a new default. */
  | { kind: 'layouts' }
  | { kind: 'groups' }
  /** Someone's photos: added, removed, a caption, or another main photo. */
  | { kind: 'photos' };

/** A change as a browser receives it. */
export type ReceivedChange = LiveChange & {
  /** This tab made the change and already shows it. */
  own?: true;
};

/** What to load again when messages were missed. */
export const EVERYTHING: readonly LiveChange[] = [
  { kind: 'tree' }, { kind: 'layout' }, { kind: 'layouts' }, { kind: 'groups' }, { kind: 'photos' },
];

/** The fields of a person that open one at a time in the detail panel. */
export const EDITABLE_FIELDS = ['birthDate', 'birthPlace', 'deathDate', 'deathPlace', 'notes'] as const;
export type EditableFieldName = (typeof EDITABLE_FIELDS)[number];

/** Where someone is on the tree page. */
export interface Position {
  /** The person they have open. */
  personId: string | null;
  /** The field of that person they are editing. */
  field: EditableFieldName | null;
}

export const NOWHERE: Position = { personId: null, field: null };

/** Someone else who has the family's tree open, as the `people` message lists them. */
export interface OnlinePerson {
  userId: string;
  name: string;
  avatarUrl: string | null;
  /** 0, 1, 2 and so on; different for everyone here at the same time. */
  color: number;
  /** One entry for each of their tabs that has a person open. */
  at: Position[];
}

/**
 * Where a tab reports what it shows (see Motion). Up to a dozen times a second
 * for each tab, so it runs without the proxy and its session and database
 * checks, and stays out of traces and breadcrumbs. The ticket stands for them.
 */
export const MOTION_PATH = '/api/live/motion';
/**
 * Proof that the sender has a stream open: `hello` hands the ticket out, and
 * it is worth nothing once that stream has ended.
 */
export const LIVE_TICKET_HEADER = 'x-live-ticket';

/** Dragging more cards than this shows to others only once they are dropped. */
export const MAX_DRAGGED_CARDS = 50;

/** A point on the canvas. */
export type XY = [x: number, y: number];

/**
 * What a tab's canvas shows right now. Always complete, so only the latest one
 * matters and any before it may be skipped.
 */
export interface Motion {
  /** The layout these coordinates are from. They mean nothing on another one. */
  layoutId: string | null;
  /** The pointer, while it is over the canvas. */
  cursor: XY | null;
  /** The visible part of the canvas. Null while the tab follows someone. */
  view: [x: number, y: number, width: number, height: number] | null;
  /** The user whose view this tab follows. */
  following: string | null;
  /** Cards being dragged. `done`: just dropped here, and about to be saved. */
  drag: { cards: Record<string, XY>; done: boolean } | null;
}

export const STILL: Motion = { layoutId: null, cursor: null, view: null, following: null, drag: null };

/** `tab` is a number the server gives out: a tab's own name stays with that tab. */
export type TabMotion = Motion & { tab: number; userId: string };

export interface MotionMessage {
  /** Everyone's, replacing what the browser had. */
  all?: true;
  tabs: TabMotion[];
  /** Tabs that have left. */
  gone?: number[];
}

/** Sent with a tab's own writes, so the server can mark them `own` for it. */
export const LIVE_CLIENT_HEADER = 'x-live-client';

/** The server sends `ping` this often; a browser that hears nothing for longer reconnects. */
export const LIVE_PING_MS = 25_000;
