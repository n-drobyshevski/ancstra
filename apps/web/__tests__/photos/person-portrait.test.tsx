// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { PersonPortrait, PortraitsContext } from '@/components/photos/person-portrait';

vi.mock('@/lib/trpc/client', () => ({ trpc: {} }));
afterEach(cleanup);

const portrait = (photoId: string) => (
  <PortraitsContext value={{ p1: photoId }}><PersonPortrait personId="p1" /></PortraitsContext>
);

describe('PersonPortrait', () => {
  it('hides a photo that does not load, and shows the next one', () => {
    const { container, rerender } = render(portrait('gone'));
    const image = () => container.querySelector('img')!;
    expect(image().style.visibility).toBe('');
    fireEvent.error(image());
    expect(image().style.visibility).toBe('hidden');

    rerender(portrait('other'));
    expect(image().getAttribute('src')).toBe('/api/photos/other?size=thumb');
    expect(image().style.visibility).toBe('');
  });
});
