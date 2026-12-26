// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { TimeStrip } from '@/components/map/time-strip';
import map from '@/messages/en/map.json';

const all = { size: 10, start: 1820, end: 1850, counts: [2, 0, 1] };
const strip = (from: number | null, to: number | null) => {
  const onChange = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={{ map }}>
      <TimeStrip
        all={all} shown={[[2], [0], [1]]} parts={[{ token: '--primary', pale: false }]} bounds={{ min: 1826, max: 1843 }}
        from={from} to={to} summary="3 events" onChange={onChange}
      />
    </NextIntlClientProvider>,
  );
  return onChange;
};
const press = (name: string, key: string) => {
  const handle = screen.getByRole('slider', { name });
  // The slider moves the handle that has the focus.
  fireEvent.focus(handle);
  fireEvent.keyDown(handle, { key });
};

describe('TimeStrip', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('reads the years, not the edges of the bars', () => {
    strip(null, null);
    expect(screen.getByRole('slider', { name: 'First year' }).getAttribute('aria-valuetext')).toBe('1826');
    expect(screen.getByRole('slider', { name: 'Last year' }).getAttribute('aria-valuetext')).toBe('1843');
  });
  it('leaves the edge with one key press', () => {
    const onChange = strip(null, null);
    press('First year', 'ArrowRight');
    expect(onChange).toHaveBeenCalledWith({ from: 1827, to: null }, false);
    press('Last year', 'ArrowLeft');
    expect(onChange).toHaveBeenCalledWith({ from: null, to: 1842 }, false);
  });
  it('goes back to no limit at the first and the last event', () => {
    const onChange = strip(1827, 1842);
    press('First year', 'ArrowLeft');
    expect(onChange).toHaveBeenCalledWith({ from: null, to: 1842 }, false);
    press('Last year', 'ArrowRight');
    expect(onChange).toHaveBeenCalledWith({ from: 1827, to: null }, false);
  });
});
