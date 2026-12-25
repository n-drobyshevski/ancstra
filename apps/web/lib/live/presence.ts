/**
 * Who has a family's tree page open, which person they have open there, and
 * which field they are editing. Built from the open `/api/live` streams and
 * kept in memory, like the bus (see ./bus for what that assumes).
 *
 * It only informs. It locks nothing: saving still checks for conflicts.
 */
import { NOWHERE, type OnlinePerson, type Position } from './protocol';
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

interface Tab {
  user: PresentUser;
  color: number;
  at: Position;
  /** Tells this tab's stream that others came, went or moved. Null while it reconnects. */
  onChange: (() => void) | null;
  leaving?: ReturnType<typeof setTimeout>;
}

type Room = Map<string, Tab>;

const rooms = () => processWide('live-presence', () => new Map<string, Room>());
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

function tellOthers(room: Room, userId: string): void {
  for (const tab of [...room.values()]) if (tab.user.id !== userId) tab.onChange?.();
}

/** A tab's stream opened. Returns what to call when it ends. */
export function join(familyId: string, user: PresentUser, tabName: string, onChange: () => void): () => void {
  let room = rooms().get(familyId);
  if (!room) rooms().set(familyId, (room = new Map()));
  const here = room;
  const key = keyOf(user.id, tabName);
  const before = here.get(key);
  clearTimeout(before?.leaving);
  const tab: Tab = { user, color: colorFor(here, user.id), at: before?.at ?? NOWHERE, onChange };
  here.set(key, tab);
  tellOthers(here, user.id);

  return () => {
    // The tab may have reconnected before its old stream was noticed to be dead.
    if (here.get(key) !== tab) return;
    tab.onChange = null;
    tab.leaving = setTimeout(() => {
      here.delete(key);
      if (here.size === 0) rooms().delete(familyId);
      tellOthers(here, user.id);
    }, LEAVE_AFTER_MS);
    tab.leaving.unref?.();
  };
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
