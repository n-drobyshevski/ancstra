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

function card(nodeStyle: 'wide' | 'compact', portraits: Record<string, string>) {
  const props = {
    id: 'p1',
    data: { givenName: 'Anna', surname: 'Exampleova', sex: 'F', isLiving: false, birthDate: '1850', deathDate: '1920', nodeStyle },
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
