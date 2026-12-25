// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import React from 'react';
import treeMessages from '@/messages/en/tree.json';
import type { TreeData } from '@ancstra/shared';
import { TreeViewToggle } from '@/components/tree/tree-view-toggle';
import { TreePendingTabContext } from '@/components/tree/tree-view-switch';
import { FanRingsSkeleton, TreeFanSkeleton } from '@/components/skeletons/tree-fan-skeleton';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/components/person-create-dialog', () => ({ PersonCreateDialog: () => null }));
vi.mock('@/components/person-link-dialog', () => ({ PersonLinkDialog: () => null }));

const { TreeFanChart } = await import('@/components/tree/tree-fan-chart');

const messages = { tree: treeMessages };
const withIntl = (ui: React.ReactElement) =>
  render(<NextIntlClientProvider locale="en" messages={messages}>{ui}</NextIntlClientProvider>);

// jsdom has no layout: give the chart a box to measure.
let resizeCb: (() => void) | null = null;
beforeAll(() => {
  globalThis.ResizeObserver = class {
    constructor(cb: () => void) { resizeCb = cb; }
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const person = (id: string, givenName: string, sex: 'M' | 'F') =>
  ({ id, givenName, surname: 'Kravchenko', sex, birthDate: null, deathDate: null, isLiving: false }) as never;

const treeData = {
  persons: [person('c', 'Ivan', 'M'), person('f', 'Petr', 'M'), person('m', 'Anna', 'F')],
  families: [{ id: 'fam', partner1Id: 'f', partner2Id: 'm' }],
  childLinks: [{ familyId: 'fam', personId: 'c' }],
} as unknown as TreeData;

describe('TreeViewToggle', () => {
  it('offers Tree / Fan / List when it can switch charts', () => {
    const onSetChart = vi.fn();
    const onSetView = vi.fn();
    withIntl(<TreeViewToggle view="canvas" chart="tree" onSetView={onSetView} onSetChart={onSetChart} />);
    expect(screen.getByRole('tab', { name: 'Tree' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Fan' }), { button: 0 });
    expect(onSetChart).toHaveBeenCalledWith('fan');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'List' }), { button: 0 });
    expect(onSetView).toHaveBeenCalledWith('table');
  });

  it('shows the picked tab while its view is still loading', () => {
    withIntl(
      <TreePendingTabContext value="list">
        <TreeViewToggle view="canvas" chart="tree" onSetView={vi.fn()} onSetChart={vi.fn()} />
      </TreePendingTabContext>,
    );
    expect(screen.getByRole('tab', { name: 'List' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: 'Tree' }).getAttribute('aria-selected')).toBe('false');
  });

  it('keeps Canvas / Table without a chart switch', () => {
    withIntl(<TreeViewToggle view="table" onSetView={vi.fn()} />);
    expect(screen.getByRole('tab', { name: 'Table' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Fan' })).toBeNull();
  });
});

describe('fan skeleton', () => {
  it('draws a centre and 2 + 4 + 8 wedges', () => {
    const { container } = render(<FanRingsSkeleton />);
    expect(container.querySelectorAll('path')).toHaveLength(14);
    expect(container.querySelectorAll('circle')).toHaveLength(1);
  });

  it('marks the whole fallback busy', () => {
    const { container } = render(<TreeFanSkeleton />);
    expect(container.firstElementChild?.getAttribute('aria-busy')).toBe('true');
  });
});

describe('TreeFanChart', () => {
  const renderFan = (props: Partial<React.ComponentProps<typeof TreeFanChart>> = {}) => {
    const onRootChange = vi.fn();
    const onSelect = vi.fn();
    const utils = withIntl(
      <TreeFanChart treeData={treeData} rootId="c" onRootChange={onRootChange} selectedId={null}
        onSelect={onSelect} canEdit={false} {...props} />,
    );
    return { ...utils, onRootChange, onSelect };
  };

  it('shows the ring skeleton until it has measured its box', () => {
    const { container } = renderFan({ desktop: true });
    expect(container.querySelector('[aria-busy], svg path.fill-muted')).toBeTruthy();
    expect(screen.queryByRole('group', { name: /Ancestor chart/ })).toBeNull();
  });

  it('on desktop: full height with a person selected, double-click recentres, desktop hint', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      { width: 800, height: 600, top: 100 } as DOMRect,
    );
    const { onRootChange } = renderFan({ desktop: true, selectedId: 'f' });
    act(() => resizeCb?.());
    const svg = screen.getByRole('group', { name: /Ancestor chart for Ivan/ });
    // No bottom-sheet allowance on desktop: min(800, 600).
    expect(svg.getAttribute('height')).toBe('600');
    fireEvent.doubleClick(screen.getByRole('button', { name: /Petr Kravchenko, father of Ivan/ }));
    expect(onRootChange).toHaveBeenCalledWith('f');
    expect(screen.getByText(/double-click to put in the centre/)).toBeTruthy();
  });

  it('on phones: shrinks above the detail sheet', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      { width: 800, height: 600, top: 100 } as DOMRect,
    );
    renderFan({ selectedId: 'f' });
    act(() => resizeCb?.());
    const svg = screen.getByRole('group', { name: /Ancestor chart for Ivan/ });
    expect(Number(svg.getAttribute('height'))).toBeLessThan(600);
  });
});
