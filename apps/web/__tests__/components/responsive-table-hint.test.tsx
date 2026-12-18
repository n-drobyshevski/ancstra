// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { act } from 'react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { render, screen } from '@testing-library/react';
import { ResponsiveTable } from '@/components/ui/responsive-table';
import { FormFactorProvider, type FormFactorHint } from '@/lib/device/form-factor';
import { installMatchMediaMock } from '../helpers/match-media-mock';

function Page({ hint }: { hint?: FormFactorHint }) {
  const table = <ResponsiveTable desktop={<p>desktop table</p>} mobile={<p>phone list</p>} />;
  return hint ? <FormFactorProvider hint={hint}>{table}</FormFactorProvider> : table;
}

// renderToString runs the server snapshot of useSyncExternalStore, so it
// shows what the server sends for each hint.
describe('ResponsiveTable on the server', () => {
  it('sends only the phone list when the hint says phone', () => {
    const html = renderToString(<Page hint="phone" />);
    expect(html).toContain('phone list');
    expect(html).not.toContain('desktop table');
  });

  it('sends only the table when the hint says desktop', () => {
    const html = renderToString(<Page hint="desktop" />);
    expect(html).toContain('desktop table');
    expect(html).not.toContain('phone list');
  });

  it('sends both without a hint, as before', () => {
    const html = renderToString(<Page />);
    expect(html).toContain('desktop table');
    expect(html).toContain('phone list');
  });
});

describe('ResponsiveTable in the browser', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('follows the real width on a client render', () => {
    installMatchMediaMock(400);
    render(<Page hint="desktop" />);
    expect(screen.getByText('phone list')).toBeTruthy();
    expect(screen.queryByText('desktop table')).toBeNull();
  });

  it('corrects a wrong guess after hydration without a mismatch', async () => {
    // A phone held sideways: the user agent says phone, the screen is wide.
    installMatchMediaMock(915);
    const container = document.createElement('div');
    container.innerHTML = renderToString(<Page hint="phone" />);
    document.body.appendChild(container);
    const onRecoverableError = vi.fn();
    await act(async () => {
      hydrateRoot(container, <Page hint="phone" />, { onRecoverableError });
    });
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.textContent).toContain('desktop table');
    expect(container.textContent).not.toContain('phone list');
  });
});

describe('ResponsiveTable without a hint', () => {
  it('keeps both layouts on a client render, leaving the choice to CSS', () => {
    installMatchMediaMock(400);
    render(<Page />);
    expect(screen.getByText('phone list')).toBeTruthy();
    expect(screen.getByText('desktop table')).toBeTruthy();
  });
});
