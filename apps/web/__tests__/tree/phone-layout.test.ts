import { describe, it, expect } from 'vitest';
import type { ChildLink, FamilyRecord, PersonListItem, TreeData } from '@ancstra/shared';
import { applyDagreLayout, treeDataToFlow } from '../../components/tree/tree-utils';
import { applyPhoneTreeLayout, computePhoneTreeLayout } from '../../lib/tree/phone-layout';

const person = (id: string, sex: 'M' | 'F' | 'U', birthDate: string | null = null): PersonListItem => ({
  id, givenName: id, surname: id, sex, isLiving: false, birthDate,
});
const family = (id: string, p1: string | null, p2: string | null): FamilyRecord => ({
  id, partner1Id: p1, partner2Id: p2, relationshipType: 'married', validationStatus: 'confirmed',
});
const link = (familyId: string, personId: string): ChildLink => ({
  familyId, personId, validationStatus: 'confirmed',
});

// Three generations, two marriages, a spouse who married in, and a person
// whose parents sit on different generations.
const data: TreeData = {
  persons: [
    person('gf', 'M', '1900'), person('gm', 'F', '1902'),
    person('dad', 'M', '1930'), person('mum', 'F', '1932'),
    person('aunt', 'F', '1935'), person('uncle', 'M', '1934'),
    person('kid1', 'M', '1960'), person('kid2', 'F', '1962'), person('cousin', 'U', '1965'),
    person('late', 'M', '1950'),
  ],
  families: [
    family('f1', 'gf', 'gm'),
    family('f2', 'dad', 'mum'),
    family('f3', 'uncle', 'aunt'),
    family('f4', 'gf', 'aunt'),
  ],
  childLinks: [
    link('f1', 'dad'), link('f1', 'aunt'),
    link('f2', 'kid1'), link('f2', 'kid2'),
    link('f3', 'cousin'),
    link('f4', 'late'),
  ],
};

describe('phone tree layout', () => {
  it('places every node where the client layout would', () => {
    const { nodes, edges } = treeDataToFlow(data, { genealogicalOrdering: true });
    const client = applyDagreLayout(nodes, edges, undefined, 'compact', { genealogicalOrdering: true });
    const applied = applyPhoneTreeLayout(nodes, computePhoneTreeLayout(data, 'fp'));

    expect(applied).not.toBeNull();
    expect(applied!.map((n) => n.id)).toEqual(client.map((n) => n.id));
    applied!.forEach((n, i) => {
      expect(n.position.x).toBeCloseTo(client[i].position.x, 1);
      expect(n.position.y).toBeCloseTo(client[i].position.y, 1);
    });
  });

  it('refuses a layout made for a different number of nodes', () => {
    const { nodes } = treeDataToFlow(data, { genealogicalOrdering: true });
    const layout = computePhoneTreeLayout(data, 'fp');
    expect(applyPhoneTreeLayout(nodes.slice(1), layout)).toBeNull();
  });
});
