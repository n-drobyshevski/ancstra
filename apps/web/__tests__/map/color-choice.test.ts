// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { colorModeOf, readRememberedColor, rememberColor } from '@/lib/map/color-choice';

describe('the colors the map opens with', () => {
  it('are by surname until somebody chooses', () => {
    expect(colorModeOf(null, null, false)).toBe('surname');
  });

  it('are the last choice, one color for all included', () => {
    expect(colorModeOf(null, 'group', false)).toBe('group');
    expect(colorModeOf(null, 'none', false)).toBeNull();
  });

  it('follow the link first', () => {
    expect(colorModeOf('events', 'group', false)).toBe('events');
    expect(colorModeOf('none', 'group', false)).toBeNull();
  });

  it('leave remembered branches out in a tree without a person to see them from', () => {
    expect(colorModeOf(null, 'branch', true)).toBe('branch');
    expect(colorModeOf(null, 'branch', false)).toBe('surname');
    // Just chosen: the page asks for the person.
    expect(colorModeOf('branch', 'branch', false)).toBe('branch');
  });
});

describe('what the browser remembers', () => {
  beforeEach(() => window.localStorage.clear());

  it('is nothing at first', () => {
    expect(readRememberedColor()).toEqual({ choice: null, root: null });
  });

  it('keeps the choice and the person apart', () => {
    rememberColor({ choice: 'branch' });
    rememberColor({ root: 'p1' });
    rememberColor({ choice: 'events' });
    expect(readRememberedColor()).toEqual({ choice: 'events', root: 'p1' });
  });

  it('ignores a value it doesn’t know', () => {
    window.localStorage.setItem('ancstra-map-color', 'rainbow');
    expect(readRememberedColor().choice).toBeNull();
  });
});
