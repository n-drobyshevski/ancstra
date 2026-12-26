// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { ReactFlowProvider } from '@xyflow/react';
import { PersonNode } from '@/components/tree/person-node';
import { NO_PORTRAITS, PortraitsContext } from '@/components/photos/person-portrait';
import messages from '@/messages/en/tree.json';

vi.mock('@/lib/trpc/client', () => ({ trpc: {} }));

function card(nodeStyle: 'wide' | 'compact', portraits: Record<string, string>, data: object = {}) {
  const props = {
    id: 'p1',
    data: { givenName: 'Anna', surname: 'Exampleova', sex: 'F', isLiving: false, birthDate: '1850', deathDate: '1920', nodeStyle, ...data },
  } as unknown as ComponentProps<typeof PersonNode>;
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={{ tree: messages }}>
      <ReactFlowProvider>
        <PortraitsContext value={portraits}><PersonNode {...props} /></PortraitsContext>
      </ReactFlowProvider>
    </NextIntlClientProvider>,
  );
}

describe('photo on a tree card', () => {
  it('shows the person\'s own photo on a wide card, and nothing without one', () => {
    expect(card('wide', { p1: 'photo-1', p2: 'photo-2' })).toContain('src="/api/photos/photo-1?size=thumb"');
    expect(card('wide', { p2: 'photo-2' })).not.toContain('<img');
    expect(card('wide', NO_PORTRAITS)).not.toContain('<img');
  });

  it('leaves compact cards alone', () => {
    expect(card('compact', { p1: 'photo-1' })).toBe(card('compact', NO_PORTRAITS));
  });
});

describe('birthplace on a tree card', () => {
  const place = { birthPlace: 'Examplegrad' };

  it('is on every wide card, however long the name is and with or without a photo', () => {
    const long = { ...place, givenName: 'Anna-Maria Konstantinovna', surname: 'Exampleova-Longname' };
    for (const portraits of [NO_PORTRAITS, { p1: 'photo-1' }]) {
      expect(card('wide', portraits, place)).toContain('>Examplegrad<');
      expect(card('wide', portraits, long)).toContain('>Examplegrad<');
    }
  });

  it('is left out of compact cards, which have no room for it', () => {
    expect(card('compact', NO_PORTRAITS, place)).not.toContain('Examplegrad');
  });
});

describe('living status on a tree card', () => {
  const dates = { birthDate: null, deathDate: null };
  it('says "living" only about people known to be', () => {
    expect(card('wide', {}, { ...dates, isLiving: true, livingSource: 'stated' })).toContain('living');
    expect(card('wide', {}, { ...dates, isLiving: true, livingSource: 'none' })).not.toContain('living');
    expect(card('wide', {}, { ...dates, isLiving: true, livingSource: 'none' })).toContain(messages.node.noDates);
  });
});
