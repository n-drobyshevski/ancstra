/**
 * What this tab does itself, as opposed to what it hears about: its name, and
 * the people it created.
 */
import { LIVE_CLIENT_HEADER } from './protocol';

let name: string | null = null;

export function tabName(): string {
  // Not crypto.randomUUID: it is missing on plain-http addresses other than localhost.
  name ??= Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  return name;
}

/**
 * Headers for a write whose result this tab shows by itself, so the message
 * about it doesn't make the tab load the tree a second time.
 */
export function ownWriteHeaders(): Record<string, string> {
  return { [LIVE_CLIENT_HEADER]: tabName() };
}

const createdHere = new Set<string>();

/** This tab created the person, so it is the one to save where their card goes. */
export function markCreatedHere(personId: string): void {
  createdHere.add(personId);
}

export function wasCreatedHere(personId: string): boolean {
  return createdHere.has(personId);
}
