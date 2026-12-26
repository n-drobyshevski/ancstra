import { describe, it, expect, vi } from 'vitest';

// The header modules import client-only UI; only the pure helpers are tested.
vi.mock('@/lib/trpc/client', () => ({ trpc: {} }));
vi.mock('@/components/auth/user-button', () => ({ UserButton: () => null }));
vi.mock('@/components/sidebar/locale-switcher', () => ({ LocaleSwitcher: () => null }));
vi.mock('@/components/mode-toggle', () => ({ ModeToggle: () => null }));
vi.mock('@/components/layout/mobile-nav', () => ({ SIDEBAR_VARIANT: 'hybrid' }));

import { readActiveFamilyHint, ACTIVE_FAMILY_HINT_COOKIE } from '@/lib/auth/active-family-hint-cookie';
import { sectionPathFor } from '@/components/layout/family-switcher';
import { sectionKeyFor } from '@/components/app-header';

describe('readActiveFamilyHint', () => {
  it('finds the hint among other cookies', () => {
    expect(readActiveFamilyHint(`a=1; ${ACTIVE_FAMILY_HINT_COOKIE}=fam-123; b=2`)).toBe('fam-123');
  });
  it('returns null when absent or empty', () => {
    expect(readActiveFamilyHint('a=1; b=2')).toBeNull();
    expect(readActiveFamilyHint(`${ACTIVE_FAMILY_HINT_COOKIE}=`)).toBeNull();
    expect(readActiveFamilyHint('')).toBeNull();
  });
  it('does not match a cookie whose name merely contains the hint name', () => {
    expect(readActiveFamilyHint(`x-${ACTIVE_FAMILY_HINT_COOKIE}=nope`)).toBeNull();
  });
});

describe('sectionPathFor (where a family switch lands)', () => {
  it('drops record ids — they do not exist in the other family', () => {
    expect(sectionPathFor('/persons/abc-123')).toBe('/persons');
    expect(sectionPathFor('/research/item/xyz')).toBe('/research');
  });
  it('keeps research list sub-sections', () => {
    expect(sectionPathFor('/research/factsheets/f1')).toBe('/research/factsheets');
    expect(sectionPathFor('/research/threads')).toBe('/research/threads');
  });
  it('keeps the locale prefix', () => {
    expect(sectionPathFor('/ru/tree')).toBe('/ru/tree');
    expect(sectionPathFor('/ru/persons/abc')).toBe('/ru/persons');
  });
  it('falls back to the dashboard at the root', () => {
    expect(sectionPathFor('/')).toBe('/dashboard');
    expect(sectionPathFor('/ru')).toBe('/ru/dashboard');
  });
});

describe('sectionKeyFor (page title in the header)', () => {
  it('prefers the most specific section', () => {
    expect(sectionKeyFor('/research/factsheets/f1')).toBe('factsheets');
    expect(sectionKeyFor('/research')).toBe('recordSearch');
    expect(sectionKeyFor('/research/records/r1')).toBe('records');
  });
  it('maps routes to nav labels, ignoring the locale', () => {
    expect(sectionKeyFor('/persons/abc')).toBe('people');
    expect(sectionKeyFor('/ru/tree')).toBe('tree');
    expect(sectionKeyFor('/import')).toBe('importExport');
  });
  it('does not match on a shared prefix alone', () => {
    expect(sectionKeyFor('/treehouse')).toBeNull();
  });
});
