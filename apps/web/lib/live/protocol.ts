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
  | { kind: 'groups' };

/** A change as a browser receives it. */
export type ReceivedChange = LiveChange & {
  /** This tab made the change and already shows it. */
  own?: true;
};

/** What to load again when messages were missed. */
export const EVERYTHING: readonly LiveChange[] = [
  { kind: 'tree' }, { kind: 'layout' }, { kind: 'layouts' }, { kind: 'groups' },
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

/** Sent with a tab's own writes, so the server can mark them `own` for it. */
export const LIVE_CLIENT_HEADER = 'x-live-client';

/** The server sends `ping` this often; a browser that hears nothing for longer reconnects. */
export const LIVE_PING_MS = 25_000;
