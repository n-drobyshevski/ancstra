/**
 * The browser's side of presence: who else is here, by the person they have
 * open, and telling the server where this tab is.
 */
import { NOWHERE, type EditableFieldName, type OnlinePerson, type Position } from './protocol';
import { tabName } from './tab';

/** Clicking through people quickly sends only where the user stopped. */
const SEND_AFTER_MS = 100;

/** Someone who has a certain person open. */
export interface Visitor {
  userId: string;
  name: string;
  color: number;
  /** The fields of that person they are editing. */
  fields: EditableFieldName[];
}

const NOBODY: readonly OnlinePerson[] = [];
const NO_VISITORS: readonly Visitor[] = [];

export class PresenceClient {
  private people = NOBODY;
  private visitors = new Map<string, readonly Visitor[]>();
  private readonly listeners = new Set<() => void>();

  private at = NOWHERE;
  /** What the server knows; null when it may have forgotten. */
  private told: Position | null = NOWHERE;
  private connected = false;
  private sending = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly everyone = (): readonly OnlinePerson[] => this.people;

  /** The same array until something about this person's visitors changes, so only their card renders again. */
  readonly visitorsOf = (personId: string): readonly Visitor[] => this.visitors.get(personId) ?? NO_VISITORS;

  show(people: readonly OnlinePerson[]): void {
    if (people.length === 0 && this.people.length === 0) return;
    const next = new Map<string, Visitor[]>();
    for (const { userId, name, color, at } of people) {
      for (const { personId, field } of at) {
        if (!personId) continue;
        const list = next.get(personId) ?? [];
        next.set(personId, list);
        let visitor = list.find((v) => v.userId === userId);
        if (!visitor) list.push((visitor = { userId, name, color, fields: [] }));
        if (field && !visitor.fields.includes(field)) visitor.fields.push(field);
      }
    }
    const before = this.visitors;
    this.visitors = new Map([...next].map(([id, list]) => {
      const old = before.get(id);
      return [id, old && JSON.stringify(old) === JSON.stringify(list) ? old : list] as const;
    }));
    this.people = people;
    for (const listener of [...this.listeners]) listener();
  }

  /** This tab's user opened a person or a field. */
  announce(change: Partial<Position>): void {
    this.at = { ...this.at, ...change };
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tell(), SEND_AFTER_MS);
  }

  /** The stream is open. After a restart the server no longer knows where this tab is. */
  opened(): void {
    this.connected = true;
    if (this.at !== NOWHERE) this.told = null;
    void this.tell();
  }

  /** The stream is gone for good, or this page is. */
  closed(): void {
    this.connected = false;
    clearTimeout(this.timer);
    this.show(NOBODY);
  }

  private async tell(): Promise<void> {
    if (!this.connected || this.sending) return;
    const { at, told } = this;
    if (told && at.personId === told.personId && at.field === told.field) return;
    this.sending = true;
    this.told = at;
    // If this fails the stream is most likely down too, and `opened` sends it again.
    await fetch('/api/live/presence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client: tabName(), ...at }),
    }).catch(() => {});
    this.sending = false;
    await this.tell();
  }
}
