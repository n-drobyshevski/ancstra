import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { eq, inArray, or } from 'drizzle-orm';
import { factsheetLinks, factsheets, researchFacts, type FamilyDatabase } from '@ancstra/db';
import {
  datesFromFacts,
  getFactsheetCluster,
  livingPersonsOfFactsheets,
  resolveName,
  reviewFactsheet,
  suggestFactsheetLinks,
  type FactsheetReview,
} from '@ancstra/research';
import { LIVING_LABEL, LIVING_REFUSAL } from '../privacy';
import { McpToolError, openFamily } from '../auth';
import { runTool } from '../tool-kit';
import { READ_ONLY, familyArg } from './shared';
import { familyBlockers, promotionBlockers } from './promote';

const SUGGESTIONS_CAP = 15;

/** The review as the connector shows it. */
export function reviewView(review: FactsheetReview) {
  return { ready: review.blocking.length === 0, blocking: review.blocking, warnings: review.warnings };
}

async function loadSheet(db: FamilyDatabase, id: string) {
  const sheet = await db.select().from(factsheets).where(eq(factsheets.id, id)).get();
  if (!sheet) throw new McpToolError(`No factsheet ${id}.`);
  return sheet;
}

export function registerReviewTools(server: McpServer) {
  server.registerTool(
    'review_factsheet',
    {
      title: 'Review a factsheet',
      description:
        'Check a factsheet before it is marked ready. Read-only. blocking issues keep it from ready (build_factsheet with ready=true refuses while any remain): a fact with no saved source; a quote that is not in its source\'s excerpt; an unresolved conflict; impossible dates (died before born, older than 110, married before 12) and, across parent_child and spouse links, impossible dates between the two people (a parent younger than 12 or born after the child, …); a parent known only from the child\'s patronymic but rated above low; a tie to a person who may be living. warnings are for you to weigh: unlikely dates, a link that no fact supports (no evidence fact on the link and no parent_name/child_name/spouse_name/sibling_name fact naming the other person), a look-alike already in the tree, a confidence higher than the sources allow, a fact with no quote. Each issue has a code, a message and the fact, link or person it is about. Only the check at the moment a factsheet is set to ready is enforced; factsheets that are already ready keep their status.',
      inputSchema: z.object({ family: familyArg, factsheet_id: z.string().min(1) }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    runTool('review_factsheet', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      const sheet = await loadSheet(fam.db, input.factsheet_id);
      const living = (await livingPersonsOfFactsheets(fam.db, [sheet.id])).has(sheet.id);
      const review = await reviewFactsheet(fam.db, sheet.id);
      return { factsheetId: sheet.id, title: living ? null : sheet.title, status: sheet.status, ...reviewView(review) };
    }),
  );

  server.registerTool(
    'suggest_links',
    {
      title: 'Suggest links for a factsheet',
      description:
        'Which other factsheets might this one be linked to? Compares the relative-name facts (parent_name, child_name, spouse_name, sibling_name) of this factsheet with the names of the others (given_name/surname/name facts, or the title when a factsheet has no name facts), and the relative-name facts of the others with this factsheet\'s name. Returns up to ' + SUGGESTIONS_CAP + ' suggestions, best first: { factsheetId, title, relationship (parent_child, spouse or sibling; for parent_child the parent is `from`), role (what that factsheet would be to this one: parent, child, spouse, sibling), score (0 to 1; a single first name scores lower than a full name), why }. It only suggests: nothing is linked; check the sources, then call link_factsheets. A factsheet tied to a person who may be living is shown as "Living person" with no values.',
      inputSchema: z.object({ family: familyArg, factsheet_id: z.string().min(1) }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    runTool('suggest_links', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      const sheet = await loadSheet(fam.db, input.factsheet_id);
      const own = await livingPersonsOfFactsheets(fam.db, [sheet.id]);
      if (own.has(sheet.id)) throw new McpToolError(LIVING_REFUSAL);
      const found = (await suggestFactsheetLinks(fam.db, sheet.id)).slice(0, SUGGESTIONS_CAP);
      const living = await livingPersonsOfFactsheets(fam.db, found.map((s) => s.suggestedFactsheetId));
      return {
        factsheetId: sheet.id,
        suggestions: found.map((s) => {
          const base = { factsheetId: s.suggestedFactsheetId, relationship: s.relationshipType, role: s.role, score: Math.round(s.score * 100) / 100 };
          return living.has(s.suggestedFactsheetId)
            ? { ...base, title: LIVING_LABEL, living: true, why: 'A relative-name fact agrees with a factsheet tied to a person who may be living.' }
            : {
                ...base,
                title: s.suggestedFactsheetTitle,
                // Ids and types only: the values are in get_factsheet.
                why: s.factOn === 'this'
                  ? `Your ${s.factType} fact ${s.factId} agrees with the ${s.score === 0.5 ? 'title' : 'name'} of the suggested factsheet.`
                  : `The ${s.factType} fact ${s.factId} on the suggested factsheet agrees with the name of the factsheet you asked about.`,
              };
        }),
      };
    }),
  );

  server.registerTool(
    'get_family_group',
    {
      title: 'Get a family group',
      description:
        'The family a factsheet belongs to: every factsheet connected to it by links (the group promote_factsheet mode "cluster" would promote together). Per member: title, status, a summary of its facts (count, by type, name, birth, death, sex) and its review (blocking issues and warnings, as review_factsheet). Also the links between members, and clusterBlockers: what stops the group from being promoted together (a member that is not ready, an unresolved conflict, a strong duplicate in the tree, blocking review issues, a member tied to a person who may be living). promotable is true when there are none. Read-only. A member tied to a person who may be living is shown as "Living person" and nothing else.',
      inputSchema: z.object({ family: familyArg, factsheet_id: z.string().min(1) }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    runTool('get_family_group', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      const root = await loadSheet(fam.db, input.factsheet_id);
      const ids = await getFactsheetCluster(fam.db, root.id);
      const sheets = await fam.db.select().from(factsheets).where(inArray(factsheets.id, ids)).all();
      const facts = await fam.db.select().from(researchFacts).where(inArray(researchFacts.factsheetId, ids)).all();
      const links = await fam.db
        .select()
        .from(factsheetLinks)
        .where(or(inArray(factsheetLinks.fromFactsheetId, ids), inArray(factsheetLinks.toFactsheetId, ids)))
        .all();
      const living = await livingPersonsOfFactsheets(fam.db, ids);

      const clusterBlockers: string[] = [];
      const members = [];
      for (const s of sheets.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) {
        const inTree = s.status === 'promoted' || s.status === 'merged';
        if (living.has(s.id)) {
          members.push({ factsheetId: s.id, title: LIVING_LABEL, living: true, status: s.status, personId: living.get(s.id)![0] });
          if (!inTree) clusterBlockers.push(`Factsheet ${s.id} is tied to a person who may be living (${living.get(s.id)![0]}); it cannot be promoted through the connector.`);
          continue;
        }
        const own = facts.filter((f) => f.factsheetId === s.id && f.accepted !== false);
        const name = resolveName(own);
        const dates = datesFromFacts(own);
        const byType: Record<string, number> = {};
        for (const f of own) byType[f.factType] = (byType[f.factType] ?? 0) + 1;
        const review = await reviewFactsheet(fam.db, s.id);
        members.push({
          factsheetId: s.id,
          title: s.title,
          status: s.status,
          ...(inTree ? { personId: s.promotedPersonId } : {}),
          facts: {
            count: own.length,
            byType,
            name: name ? `${name.givenName} ${name.surname}`.trim() : null,
            birth: dates.birth,
            death: dates.death,
            sex: dates.sex === 'U' ? null : dates.sex,
          },
          review: reviewView(review),
        });
        // Someone in the tree is linked to, not promoted again.
        if (inTree || s.status === 'dismissed') continue;
        for (const b of await promotionBlockers(fam.db, s.id, 'create')) clusterBlockers.push(`"${s.title}" (${s.id}): ${b}`);
        if (review.blocking.length > 0) {
          clusterBlockers.push(`"${s.title}" (${s.id}): ${review.blocking.length} blocking review issue${review.blocking.length === 1 ? '' : 's'}: ${[...new Set(review.blocking.map((i) => i.code))].join(', ')}.`);
        }
      }
      clusterBlockers.push(...(await familyBlockers(fam.db, ids)));
      if (!sheets.some((s) => s.status === 'draft' || s.status === 'ready')) clusterBlockers.push('Everyone in this group is in the tree already.');
      return {
        rootFactsheetId: root.id,
        members,
        links: links.map((l) => ({ id: l.id, from: l.fromFactsheetId, to: l.toFactsheetId, relationship: l.relationshipType, confidence: l.confidence })),
        promotable: clusterBlockers.length === 0,
        clusterBlockers,
      };
    }),
  );
}
