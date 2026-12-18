import { describe, expect, it } from 'vitest';
import { assignBusLanes, busKey, type Bus } from '@/lib/tree/bus-lanes';

const row = { parentBottomY: 64, childTopY: 160 };

describe('assignBusLanes', () => {
  it('leaves a family alone when no other bus is near', () => {
    const lanes = assignBusLanes([
      { familyId: 'a', trunkX: 100, childXs: [40, 160], ...row },
      { familyId: 'b', trunkX: 600, childXs: [560, 640], ...row },
    ]);
    expect(lanes.size).toBe(0);
  });

  it('puts two families whose child lines meet at different heights', () => {
    // Two wives of one man side by side; the first family's line reaches
    // right up to where the second one's starts.
    const buses: Bus[] = [
      { familyId: 'first', trunkX: 437, childXs: [275, 410], ...row },
      { familyId: 'second', trunkX: 660, childXs: [450, 525, 632], ...row },
    ];
    const lanes = assignBusLanes(buses);
    const a = lanes.get(busKey('first', 160))!;
    const b = lanes.get(busKey('second', 160))!;
    expect(a).not.toBe(b);
    expect(Math.abs(a - b)).toBeGreaterThanOrEqual(10);
    // The first family's trunk comes down inside the second one's line, so
    // the first family goes on top: its trunk then stops above that line.
    expect(a).toBeLessThan(b);
  });

  it('keeps every lane inside the gap between the rows', () => {
    const buses: Bus[] = Array.from({ length: 8 }, (_, i) => ({
      familyId: `f${i}`,
      trunkX: i * 50,
      childXs: [i * 50 + 80],
      parentBottomY: 64,
      childTopY: 100,
    }));
    const lanes = assignBusLanes(buses);
    expect(lanes.size).toBe(8);
    for (const v of lanes.values()) expect(Math.abs(v)).toBeLessThan(18);
  });

  it('treats each child row of one family as its own bus', () => {
    const lanes = assignBusLanes([
      { familyId: 'a', trunkX: 100, childXs: [60, 140], ...row },
      { familyId: 'b', trunkX: 200, childXs: [150], ...row },
      { familyId: 'a', trunkX: 100, childXs: [100], parentBottomY: 64, childTopY: 260 },
    ]);
    expect(lanes.has(busKey('a', 160))).toBe(true);
    expect(lanes.has(busKey('a', 260))).toBe(false);
  });
});
