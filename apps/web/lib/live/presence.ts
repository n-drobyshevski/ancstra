/**
 * Who has a family's tree page open, which person they have open there, which
 * field they are editing, and what their canvas shows. Built from the open
 * `/api/live` streams and kept in memory, like the bus (see ./bus for what
 * that assumes).
 *
 * It only informs. It locks nothing: saving still checks for conflicts.
 */
import { NOWHERE, STILL, type Motion, type OnlinePerson, type Position, type TabMotion } from './protocol';
import { processWide } from './process-wide';

/**
 * Streams end every few minutes and the browser reconnects within a second or
 * two. Until this long after, the person counts as still here.
 */
const LEAVE_AFTER_MS = 5_000;

export interface PresentUser {
  id: string;
  name: string;
  avatarUrl: string | null;
}

/** A tab's stream, as told about the others. */
export interface TabListener {
  /** Someone came, went, or opened another person or field. */
  onPeople: () => void;
  /** What a tab's canvas shows; null when that tab has left. */
  onMotion: (tab: number, motion: TabMotion | null) => void;
}

interface Tab {
  user: PresentUser;
  color: number;
  at: Position;
  /** Names the tab to others. */
  number: number;
  motion: Motion;
  /** Whether this user's drags are saved, and so may show for others. */
  movesCards: boolean;
  /** Null while the tab reconnects. */
  listener: TabListener | null;
  leaving?: ReturnType<typeof setTimeout>;
}

type Room = Map<string, Tab>;

const rooms = () => processWide('live-presence', () => new Map<string, Room>());
const tickets = () => processWide('live-tickets', () => new Map<string, { room: Room; tab: Tab }>());
const counter = () => processWide('live-tab-counter', () => ({ last: 0 }));
/** With the user in it, so nobody can speak for someone else's tab. */
const keyOf = (userId: string, tab: string) => `${userId} ${tab}`;

/** One colour per person for as long as they are here, the same on every screen. */
function colorFor(room: Room, userId: string): number {
  const taken = new Set<number>();
  for (const tab of room.values()) {
    if (tab.user.id === userId) return tab.color;
    taken.add(tab.color);
  }
  let color = 0;
  while (taken.has(color)) color += 1;
  return color;
}

const listeners = (room: Room, userId: string) =>
  [...room.values()].flatMap((tab) => (tab.user.id !== userId && tab.listener ? [tab.listener] : []));

function tellOthers(room: Room, userId: string): void {
  for (const listener of listeners(room, userId)) listener.onPeople();
}

function tellMotion(room: Room, tab: Tab, gone = false): void {
  const motion = gone ? null : { tab: tab.number, userId: tab.user.id, ...tab.motion };
  for (const listener of listeners(room, tab.user.id)) listener.onMotion(tab.number, motion);
}

/**
 * A tab's stream opened. Returns the ticket for `showMotion`, and what to call
 * when the stream ends.
 */
export function join(
  familyId: string, user: PresentUser, tabName: string, listener: TabListener, movesCards = false,
): { ticket: string; leave: () => void } {
  let room = rooms().get(familyId);
  if (!room) rooms().set(familyId, (room = new Map()));
  const here = room;
  const key = keyOf(user.id, tabName);
  const before = here.get(key);
  clearTimeout(before?.leaving);
  const tab: Tab = {
    user,
    color: colorFor(here, user.id),
    at: before?.at ?? NOWHERE,
    number: before?.number ?? (counter().last += 1),
    motion: before?.motion ?? STILL,
    movesCards,
    listener,
  };
  here.set(key, tab);
  const ticket = crypto.randomUUID();
  tickets().set(ticket, { room: here, tab });
  tellOthers(here, user.id);

  const leave = () => {
    tickets().delete(ticket);
    // The tab may have reconnected before its old stream was noticed to be dead.
    if (here.get(key) !== tab) return;
    tab.listener = null;
    tab.leaving = setTimeout(() => {
      here.delete(key);
      if (here.size === 0) rooms().delete(familyId);
      tellOthers(here, user.id);
      tellMotion(here, tab, true);
    }, LEAVE_AFTER_MS);
    tab.leaving.unref?.();
  };
  return { ticket, leave };
}

/** Whether a stream that handed out this ticket is still open. */
export function isTicket(ticket: string): boolean {
  return tickets().has(ticket);
}

/** A tab says what its canvas shows. False when the ticket is no longer good. */
export function showMotion(ticket: string, motion: Motion): boolean {
  const entry = tickets().get(ticket);
  if (!entry) return false;
  const { room, tab } = entry;
  tab.motion = tab.movesCards ? motion : { ...motion, drag: null };
  tellMotion(room, tab);
  return true;
}

/** What everyone else's canvas shows, for a tab that just arrived. */
export function motionsExcept(familyId: string, userId: string): TabMotion[] {
  return [...(rooms().get(familyId)?.values() ?? [])]
    .filter((tab) => tab.user.id !== userId && tab.motion !== STILL)
    .map(({ number, user, motion }) => ({ tab: number, userId: user.id, ...motion }));
}

/** False when the tab has no stream here, for example after a restart; it tells again once it has. */
export function moveTo(familyId: string, userId: string, tabName: string, at: Position): boolean {
  const room = rooms().get(familyId);
  const tab = room?.get(keyOf(userId, tabName));
  if (!room || !tab) return false;
  tab.at = at;
  tellOthers(room, userId);
  return true;
}

/** Everyone but this user, in the order they came. Someone with two tabs is one person in two places. */
export function othersThan(familyId: string, userId: string): OnlinePerson[] {
  const people = new Map<string, OnlinePerson>();
  for (const { user, color, at } of rooms().get(familyId)?.values() ?? []) {
    if (user.id === userId) continue;
    let person = people.get(user.id);
    if (!person) people.set(user.id, (person = { userId: user.id, name: user.name, avatarUrl: user.avatarUrl, color, at: [] }));
    if (at.personId) person.at.push(at);
  }
  return [...people.values()];
}
