import { describe, expect, it } from 'vitest';
import { LayoutMemory } from '@/lib/tree/layout-memory';

const layout = (id: string, x = 0) => ({ id, name: 'Default', layoutData: JSON.stringify({ positions: { a: { x, y: 0 } } }) });

describe('LayoutMemory', () => {
  it('opens with the page\'s layout the first time', () => {
    const loaded = layout('l1');
    expect(new LayoutMemory().latest(loaded)).toBe(loaded);
    expect(new LayoutMemory().latest(null)).toBeNull();
  });

  it('remembers what a closed canvas showed', () => {
    const memory = new LayoutMemory();
    const loaded = layout('l1');
    let shown = loaded;
    const close = memory.attach(loaded, () => shown);
    shown = layout('l1', 50);
    close();
    expect(memory.latest(loaded)).toBe(shown);
  });

  it('reads the open canvas when the next one opens before it closes', () => {
    const memory = new LayoutMemory();
    const loaded = layout('l1');
    const first = layout('l1', 50);
    const second = layout('l1', 90);
    const closeFirst = memory.attach(loaded, () => first);
    expect(memory.latest(loaded)).toBe(first);
    const closeSecond = memory.attach(loaded, () => second);
    closeFirst();
    expect(memory.latest(loaded)).toBe(second);
    closeSecond();
    expect(memory.latest(loaded)).toBe(second);
  });

  it('remembers the layout created on the first visit, when the page had none', () => {
    const memory = new LayoutMemory();
    const created = layout('new');
    memory.attach(null, () => created)();
    expect(memory.latest(null)).toBe(created);
  });

  it('gives way to a layout the page loads later', () => {
    const memory = new LayoutMemory();
    memory.attach(layout('l1'), () => layout('l1', 50))();
    const newer = layout('l1', 70);
    expect(memory.latest(newer)).toBe(newer);
  });

  it('falls back to the page\'s layout when the canvas has none open', () => {
    const memory = new LayoutMemory();
    const loaded = layout('l1');
    memory.attach(loaded, () => null)();
    expect(memory.latest(loaded)).toBe(loaded);
  });
});
