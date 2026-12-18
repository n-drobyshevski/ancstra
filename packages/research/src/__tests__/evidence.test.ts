import { describe, it, expect } from 'vitest';
import {
  collapseWhitespace,
  quoteOccursIn,
  rootOfItem,
  analyzeSupport,
  confidenceWarning,
  type EvidenceItem,
  type EvidenceFact,
} from '../evidence';

describe('quoteOccursIn', () => {
  const text = 'Pyotr,   son of\nSergei\tTestov,\u00A0born  in Testovka.';
  it('collapses every whitespace run, NBSP included, on both sides', () => {
    expect(collapseWhitespace('a \n\t\u00A0 b')).toBe('a b');
    expect(quoteOccursIn('son of Sergei Testov, born in Testovka', text)).toBe(true);
    expect(quoteOccursIn('son  of\u00A0Sergei', text)).toBe(true);
  });
  it('normalises nothing else: case, punctuation and letters must match', () => {
    expect(quoteOccursIn('SON OF SERGEI', text)).toBe(false);
    expect(quoteOccursIn('Pyotr son of', text)).toBe(false); // the comma matters
    expect(quoteOccursIn('Petr, son of', text)).toBe(false);
    expect(quoteOccursIn('Тестов', 'Родился Тестов Пётр')).toBe(true);
    expect(quoteOccursIn('Тестов', 'Родился тестов Пётр')).toBe(false);
  });
  it('is false for an empty quote or a missing text', () => {
    expect(quoteOccursIn('   ', text)).toBe(false);
    expect(quoteOccursIn('x', null)).toBe(false);
  });
});

const item = (id: string, kind: EvidenceItem['sourceKind'], from: string | null = null): EvidenceItem => ({ id, sourceKind: kind, derivedFromItemId: from });
const map = (...items: EvidenceItem[]) => new Map(items.map((i) => [i.id, i]));
const fact = (id: string, type: string, value: string, sourceId: string | null, extra: Partial<EvidenceFact> = {}): EvidenceFact => ({
  id, factType: type, factValue: value, researchItemId: sourceId, confidence: 'medium', accepted: null, ...extra,
});

describe('rootOfItem', () => {
  it('follows derived_from chains and survives a cycle', () => {
    const items = map(item('a', 'primary'), item('b', 'derivative', 'a'), item('c', 'derivative', 'b'));
    expect(rootOfItem(items, 'c')).toBe('a');
    const loop = map(item('x', null, 'y'), item('y', null, 'x'));
    expect(['x', 'y']).toContain(rootOfItem(loop, 'x'));
  });
});

describe('analyzeSupport', () => {
  it('counts reprints of one document once', () => {
    const items = map(item('a', 'primary'), item('b', 'derivative', 'a'), item('c', 'derivative', 'a'), item('d', 'derivative'));
    const facts = [
      fact('f1', 'birth_date', '1850', 'a'), fact('f2', 'birth_date', '1850', 'b'),
      fact('f3', 'birth_date', 'abt 1850', 'c'), fact('f4', 'birth_date', '1850', 'd'),
    ];
    const s = analyzeSupport(facts[0], facts, items);
    expect(s.independentSources).toBe(2);
    expect(s.primary).toBe(1);
    expect(s.derivative).toBe(1);
  });
  it('ignores contradicting, rejected and unsourced facts', () => {
    const items = map(item('a', 'primary'), item('b', 'primary'), item('c', 'primary'));
    const facts = [
      fact('f1', 'birth_date', '1850', 'a'),
      fact('f2', 'birth_date', '1860', 'b'),
      fact('f3', 'birth_date', '1850', 'c', { accepted: false }),
      fact('f4', 'birth_date', '1850', null),
    ];
    expect(analyzeSupport(facts[0], facts, items).independentSources).toBe(1);
  });
  it('treats an unknown kind as derivative', () => {
    const items = map(item('a', null), item('b', null));
    const facts = [fact('f1', 'surname', 'Testov', 'a'), fact('f2', 'surname', 'Testov', 'b')];
    const s = analyzeSupport(facts[0], facts, items);
    expect(s).toMatchObject({ independentSources: 2, primary: 0, derivative: 2 });
  });
});

describe('confidenceWarning', () => {
  const sup = (primary: number, derivative: number, authored = 0) => ({ independentSources: primary + derivative + authored, primary, derivative, authored });
  it('allows high with one primary or two independent derivative sources', () => {
    expect(confidenceWarning('high', sup(1, 0))).toBeNull();
    expect(confidenceWarning('high', sup(0, 2))).toBeNull();
  });
  it('warns on high with one derivative, only authored or no source', () => {
    expect(confidenceWarning('high', sup(0, 1))).toMatch(/one derivative/i);
    expect(confidenceWarning('high', sup(0, 1, 3))).not.toBeNull();
    expect(confidenceWarning('high', sup(0, 0))).not.toBeNull();
  });
  it('never warns below high', () => {
    expect(confidenceWarning('medium', sup(0, 0))).toBeNull();
    expect(confidenceWarning('low', sup(0, 0))).toBeNull();
  });
});
