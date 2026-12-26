// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { PatchDiffView } from '@/components/factsheets/patch-diff-view';
import factsheet from '@/messages/en/factsheet.json';
import type { PatchDiff } from '@ancstra/research';

const fullDiff: PatchDiff = {
  factsheetId: 'F1', personId: 'P1',
  events: {
    added: [{ eventType: 'death', dateOriginal: '4 April 1950', dateSort: null, placeText: 'Leningrad', description: null }],
    modified: [{ eventId: 'E1', eventType: 'birth', deltas: [
      { field: 'placeText', before: 'St. Petersburg', after: 'Moscow' },
    ] }],
    unchanged: ['E2'],
  },
  citations: {
    added: [{ researchItemId: 'ri1', sourceTitle: 'Census 1897' }],
    unchanged: ['C1'],
  },
};

const show = (diff: PatchDiff) => render(
  <NextIntlClientProvider locale="en" messages={{ factsheet }}><PatchDiffView diff={diff} /></NextIntlClientProvider>,
).container.textContent!;

describe('PatchDiffView', () => {
  it('renders all three sections when populated', () => {
    const text = show(fullDiff);
    expect(text).toContain('New events');
    expect(text).toContain('Changed events');
    expect(text).toContain('New sources');
    expect(text).toContain('Census 1897');
    expect(text).toContain('St. Petersburg');
    expect(text).toContain('Moscow');
  });

  it('collapses empty sections (no headers for empty added/modified)', () => {
    const emptyDiff: PatchDiff = {
      factsheetId: 'F1', personId: 'P1',
      events: { added: [], modified: [], unchanged: ['E1', 'E2'] },
      citations: { added: [], unchanged: ['C1'] },
    };
    const text = show(emptyDiff);
    expect(text).toContain('3 items stay the same.');
    expect(text).not.toContain('New events');
    expect(text).not.toContain('New sources');
  });

  it('formats date deltas readably', () => {
    const diff: PatchDiff = {
      factsheetId: 'F1', personId: 'P1',
      events: { added: [], modified: [{ eventId: 'E1', eventType: 'birth', deltas: [
        { field: 'dateOriginal', before: '12 March 1887', after: '14 March 1887' },
        { field: 'dateSort', before: 18870312, after: 18870314 },
      ] }], unchanged: [] },
      citations: { added: [], unchanged: [] },
    };
    const text = show(diff);
    expect(text).toContain('12 March 1887');
    expect(text).toContain('14 March 1887');
    expect(text).not.toContain('18870314');
  });

  it('says so when nothing would change', () => {
    const emptyDiff: PatchDiff = {
      factsheetId: 'F1', personId: 'P1',
      events: { added: [], modified: [], unchanged: [] },
      citations: { added: [], unchanged: [] },
    };
    const text = show(emptyDiff);
    expect(text).toBe('Nothing would change.');
  });
});
