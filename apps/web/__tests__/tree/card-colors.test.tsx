// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { PersonListItem } from '@ancstra/shared';
import tree from '@/messages/en/tree.json';
import { TreeContextMenu } from '@/components/tree/tree-context-menu';
import { parseLayoutData, serializeLayoutData, type CardColors } from '@/components/tree/tree-utils';
import { cardTone } from '@/components/tree/groups/group-colors';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/use-experimental-features', () => ({ useResearchPreview: () => false }));
vi.mock('@/components/auth/role-gate', () => ({ RoleGate: ({ children }: { children: React.ReactNode }) => children }));

const person = (id: string) => ({ id, givenName: id, surname: 'Test', sex: 'M', isLiving: false }) as unknown as PersonListItem;
const onSet = vi.fn();
const onClose = vi.fn();
const noop = () => {};

function open(colors: CardColors | null, selectionIds = ['a']) {
  render(
    <NextIntlClientProvider locale="en" messages={{ tree }}>
      <TreeContextMenu
        trigger={{ x: 10, y: 10, surface: { kind: 'node', nodeId: 'a' }, selectionIds }}
        persons={[person('a'), person('b')]}
        colorMenu={colors ? { colors, onSet } : undefined}
        onClose={onClose} onAddRelation={noop} onDeleteRelationship={noop} onRequestDeletePerson={noop} onRequestBulkDelete={noop}
        onFocusOnPerson={noop} onSetTopologyAnchor={noop} onFitView={noop} onResetZoom={noop} onToggleMinimap={noop} onAddPerson={noop}
        onExportSelection={noop} onSetUnconfirmed={noop} onRuleOut={noop}
      />
    </NextIntlClientProvider>,
  );
}
const openColors = () => fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Card color' }), { key: 'ArrowRight' });
const checked = () => screen.getAllByRole('menuitemradio').filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.textContent);

beforeEach(() => { onSet.mockClear(); onClose.mockClear(); });
afterEach(cleanup);

describe('card colour menu', () => {
  it('offers eight colours by name and says which one the card has', () => {
    open({ a: 'teal' });
    openColors();
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(9);
    expect(checked()).toEqual(['Teal']);
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Rose' }));
    expect(onSet).toHaveBeenCalledWith(['a'], 'rose');
    expect(onClose).toHaveBeenCalled();
  });

  it('takes the colour off', () => {
    open({ a: 'teal' });
    openColors();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'No color' }));
    expect(onSet).toHaveBeenCalledWith(['a'], null);
  });

  it('colours the whole selection, without group frames in it, and marks nothing when they differ', () => {
    open({ a: 'teal' }, ['a', 'b', 'group-1']);
    openColors();
    expect(checked()).toEqual([]);
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Sky' }));
    expect(onSet).toHaveBeenCalledWith(['a', 'b'], 'sky');
  });

  it('is not there for people who cannot save it', () => {
    open(null);
    expect(screen.queryByRole('menuitem', { name: 'Card color' })).toBeNull();
  });
});

describe('colours in a saved layout', () => {
  it('survive a round trip, and are left out when there are none', () => {
    const positions = { a: { x: 1, y: 2 } };
    expect(parseLayoutData(serializeLayoutData(positions, null, 'wide', { a: 'plum' })).colors).toEqual({ a: 'plum' });
    expect(JSON.parse(serializeLayoutData(positions, null, 'wide', {}))).not.toHaveProperty('colors');
  });

  it('ignore values this version does not know', () => {
    const { colors, positions } = parseLayoutData(JSON.stringify({ positions: { a: { x: 1, y: 2 } }, colors: { a: 'plum', b: 'neon', c: null } }));
    expect(colors).toEqual({ a: 'plum' });
    expect(positions).toEqual({ a: { x: 1, y: 2 } });
    expect(parseLayoutData('{"positions":{},"colors":"red"}').colors).toBeUndefined();
  });

  it('use the palette of the tree groups', () => {
    expect(cardTone('moss')).toEqual({ bg: expect.stringContaining('var(--group-moss)'), border: 'var(--group-moss)' });
  });
});
