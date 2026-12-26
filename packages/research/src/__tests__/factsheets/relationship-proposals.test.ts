import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  ProposalClosedError, declineRelationshipProposal, getRelationshipProposal, isRelationshipProposal,
  markProposalAccepted, reopenRelationshipProposal,
} from '../../factsheets/relationship-proposals';
import { promoteFactsheetCluster, promoteSingleFactsheet, FactsheetNotPromotableError } from '../../factsheets/promote';
import { isFactsheetPromotable } from '../../factsheets/validation';
import { detectConflicts } from '../../facts/conflicts';
import { getThreadTimeline } from '../../threads/events';
import { openTestFamilyDb, type TestFamilyDb } from '../helpers/family-db';

let t: TestFamilyDb;
beforeEach(async () => {
  t = await openTestFamilyDb();
  await t.person('ivan');
  await t.person('pyotr');
  await t.thread('t1');
  await t.proposal('p1', 'ivan', 'pyotr', 'parent_name', { thread: 't1' });
});
afterEach(() => t.close());

const personCount = async () => (await t.db.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM persons`))[0]!.n;
const by = { factsheetId: 'p1', actorId: 'u' };

it('tells a proposal from other family factsheets', async () => {
  await t.sheet('household', { type: 'family_unit' });
  await t.fact('h', 'parent_name', 'Иван Петров', { sheet: 'household', person: 'pyotr' });
  await t.sheet('person');
  expect(await isRelationshipProposal(t.db, 'p1')).toBe(true);
  expect(await isRelationshipProposal(t.db, 'household')).toBe(false);
  expect(await isRelationshipProposal(t.db, 'person')).toBe(false);
});

describe('promotion', () => {
  it('refuses a proposal, alone and as a cluster, and adds nobody', async () => {
    expect((await isFactsheetPromotable(t.db, 'p1')).promotable).toBe(false);
    await expect(promoteSingleFactsheet(t.db, { factsheetId: 'p1', mode: 'create', userId: 'u' })).rejects.toThrow(FactsheetNotPromotableError);
    await expect(promoteFactsheetCluster(t.db, 'p1', 'u')).rejects.toThrow(FactsheetNotPromotableError);
    expect(await personCount()).toBe(2);
  });
});

describe('decisions', () => {
  it('closes an accepted proposal without a promoted person', async () => {
    await markProposalAccepted(t.db, (await getRelationshipProposal(t.db, 'p1'))!, { ...by, familyId: 'fam' });
    const [row] = await t.db.all(sql`SELECT status, promoted_person_id, promoted_at IS NOT NULL AS stamped FROM factsheets WHERE id = 'p1'`);
    expect(row).toEqual({ status: 'merged', promoted_person_id: null, stamped: 1 });
    await expect(declineRelationshipProposal(t.db, by)).rejects.toThrow(ProposalClosedError);
  });

  it('declines and reopens, and the thread remembers both', async () => {
    await declineRelationshipProposal(t.db, by);
    expect((await getRelationshipProposal(t.db, 'p1'))!.status).toBe('dismissed');
    await expect(declineRelationshipProposal(t.db, by)).rejects.toThrow(ProposalClosedError);
    await reopenRelationshipProposal(t.db, by);
    expect((await getRelationshipProposal(t.db, 'p1'))!.status).toBe('draft');
    const kinds = (await getThreadTimeline(t.db, 't1')).map((e) => JSON.parse(e.payloadJson!).kind);
    expect(kinds).toEqual(['relationship_declined', 'relationship_reopened']);
  });
});

it('a proposed relative is not a conflicting fact about the person', async () => {
  for (const child of ['a', 'b']) {
    await t.person(child);
    await t.proposal(`p-${child}`, 'ivan', child);
  }
  expect(await detectConflicts(t.db, 'ivan')).toEqual([]);
});
