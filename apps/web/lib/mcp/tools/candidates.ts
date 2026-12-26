import { researchChanged } from '@/lib/cache/research-changed';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { CANDIDATE_ROLES, CANDIDATE_STATUSES, withFamilyTransaction, type FamilyDatabase } from '@ancstra/db';
import {
  applyCandidateChanges,
  compareCandidates,
  datesFromFacts,
  getFactsheet,
  planCandidateChanges,
  threadExists,
  getThread,
  type FactLike,
  type TargetData,
} from '@ancstra/research';
import { McpToolError, openFamily } from '../auth';
import { livingPersonIds, maskPersonsById } from '../privacy';
import { runTool } from '../tool-kit';
import { READ_ONLY, familyArg } from './shared';

const MAX_CANDIDATES = 50;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const ROLE_HELP =
  'parent (for a person whose parents are sought), child, spouse, sibling or same_person (is this factsheet the same person as the target).';

const roleArg = z.enum(CANDIDATE_ROLES).describe(ROLE_HELP);

// What the tool advertises; the checks below report every problem with its path.
const candidateShape = z.object({
  factsheet_id: z.string().describe('A factsheet of the research layer.'),
  status: z.string().describe(`${CANDIDATE_STATUSES.join(', ')}. open: not yet judged; likely: evidence points this way; rejected: ruled out (needs a reason).`),
  reason: z.string().max(1000).optional().describe('Why. Required to reject a candidate and to bring a rejected one back.'),
});

/** The facts of a tree person who is not living, as a comparison target. */
async function personTarget(db: FamilyDatabase, personId: string): Promise<TargetData> {
  const [person] = await db.all<{ sex: string }>(sql`SELECT sex FROM persons WHERE id = ${personId}`);
  const events = await db.all<{ event_type: string; date_original: string | null; place_text: string | null }>(sql`
    SELECT event_type, date_original, place_text FROM events
    WHERE (person_id = ${personId}
        OR family_id IN (SELECT id FROM families WHERE (partner1_id = ${personId} OR partner2_id = ${personId}) AND deleted_at IS NULL))
      AND event_type IN ('birth', 'death', 'marriage') AND date_original IS NOT NULL
    ORDER BY event_type, date_sort, id`);
  const facts: FactLike[] = [];
  if (person) facts.push({ factType: 'sex', factValue: person.sex });
  for (const e of events) {
    const type = e.event_type === 'marriage' ? 'marriage_date' : `${e.event_type}_date`;
    facts.push({ factType: type, factValue: e.date_original! });
    if (e.place_text && e.event_type !== 'marriage') facts.push({ factType: `${e.event_type}_place`, factValue: e.place_text });
  }
  return { facts, dates: datesFromFacts(facts) };
}

export function registerCandidateTools(server: McpServer) {
  server.registerTool(
    'set_candidates',
    {
      title: 'Set the candidates of a research thread',
      description:
        `Record who might fill a role for the thread's target: factsheets that may be the parent, spouse, child or sibling, or the same person (role: ${ROLE_HELP}). Each candidate is open, likely or rejected. Up to ${MAX_CANDIDATES} per call; a candidate you do not mention is left as it is. A rejected candidate needs a reason and is kept for good: it is never deleted, and bringing it back (open or likely) needs a new reason. All entries are checked first (problems are listed as candidates[i]) and written together, with one thread event per change. Candidates are factsheets, never tree people. Use compare_candidates to see how they differ.`,
      inputSchema: z.object({
        family: familyArg,
        thread_id: z.string().min(1),
        role: roleArg,
        candidates: z.array(candidateShape).min(1).max(MAX_CANDIDATES),
      }),
      annotations: WRITE,
    },
    runTool('set_candidates', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research', 'research');
      if (!(await threadExists(fam.db, input.thread_id))) throw new McpToolError(`No research thread ${input.thread_id}.`);
      const { errors, changes } = await planCandidateChanges(
        fam.db,
        input.thread_id,
        input.role,
        input.candidates.map((c) => ({ factsheetId: c.factsheet_id, status: c.status as (typeof CANDIDATE_STATUSES)[number], reason: c.reason })),
      );
      if (errors.length > 0) {
        throw new McpToolError(`Nothing was changed. ${errors.length} problem${errors.length === 1 ? '' : 's'}:\n${errors.map((e) => `- ${e}`).join('\n')}`);
      }
      await withFamilyTransaction(fam.db, (tx) => applyCandidateChanges(tx, input.thread_id, input.role, changes, caller.userId));
      if (changes.length > 0) researchChanged();
      const all = await fam.db.all<{ factsheet_id: string; status: string; reason: string | null }>(
        sql`SELECT factsheet_id, status, reason FROM thread_candidates WHERE thread_id = ${input.thread_id} AND role = ${input.role} ORDER BY created_at, id`,
      );
      return {
        threadId: input.thread_id,
        role: input.role,
        changed: changes.map((c) => ({ factsheetId: c.factsheetId, from: c.before?.status ?? null, to: c.after.status })),
        candidates: all.map((c) => ({ factsheetId: c.factsheet_id, status: c.status, reason: c.reason })),
      };
    }),
  );

  server.registerTool(
    'compare_candidates',
    {
      title: 'Compare the candidates of a research thread',
      description:
        'For one role in a thread, a table per candidate: its facts (type, value, confidence, source ids, independentSources), contradictions with the target (for same_person, using the same conflict rules as get_factsheet), and date checks between candidate and target. Each check is impossible, unlikely, ok or unknown (a missing or loose date is unknown). Parent: born after the child; younger than 12 or older than 70 (father) / 55 (mother) at the birth; a mother dead before the birth, a father dead more than a year before. Spouse: married before 12. The target is a factsheet (target_factsheet_id) or a tree person (target_person_id); without either, the thread\'s own seed is used. A living target person is shown as an id only and none of their dates are used. This tool never picks a winner: it states what the facts allow, and you decide. Rejected candidates are included, with their reason.',
      inputSchema: z.object({
        family: familyArg,
        thread_id: z.string().min(1),
        role: roleArg,
        target_factsheet_id: z.string().min(1).optional(),
        target_person_id: z.string().min(1).optional(),
      }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    runTool('compare_candidates', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research', 'research');
      const thread = await getThread(fam.db, input.thread_id);
      if (!thread) throw new McpToolError(`No research thread ${input.thread_id}.`);
      if (input.target_factsheet_id && input.target_person_id) {
        throw new McpToolError('Give one target: target_factsheet_id or target_person_id, not both.');
      }
      const factsheetId = input.target_factsheet_id ?? (input.target_person_id ? undefined : thread.seedFactsheetId ?? undefined);
      const personId = input.target_person_id ?? (factsheetId ? undefined : thread.seedPersonId ?? undefined);

      let target: TargetData | null = null;
      let targetView: Record<string, unknown> | null = null;
      if (factsheetId) {
        const sheet = await getFactsheet(fam.db, factsheetId);
        if (!sheet) throw new McpToolError(`No factsheet ${factsheetId}.`);
        const facts: FactLike[] = sheet.facts.map((f) => ({ id: f.id, factType: f.factType, factValue: f.factValue, confidence: f.confidence, accepted: f.accepted }));
        target = { facts, dates: datesFromFacts(facts) };
        targetView = { factsheetId: sheet.id, title: sheet.title };
      } else if (personId) {
        const [shown] = await maskPersonsById(fam.db, [personId]);
        if (!shown) throw new McpToolError(`No person ${personId} in ${fam.familyName}.`);
        if ((await livingPersonIds(fam.db, [personId])).has(personId)) {
          // Id only: nothing about them is read or reported.
          targetView = { personId, living: true };
        } else {
          target = await personTarget(fam.db, personId);
          targetView = { personId, name: shown.name };
        }
      }
      const candidates = await compareCandidates(fam.db, thread.id, input.role, target);
      return {
        threadId: thread.id,
        role: input.role,
        target: targetView,
        ...(targetView ? {} : { note: 'No target: the thread has no seed person or factsheet and none was given, so date checks are unknown.' }),
        candidates,
      };
    }),
  );
}
