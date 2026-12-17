import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { and, eq, inArray } from 'drizzle-orm';
import { persons } from '@ancstra/db';
import { executeAnalyzeTreeGaps, executeSearchLocalTree, executeSearchWeb } from '@ancstra/ai';
import {
  ChroniclingAmericaProvider,
  NARAProvider,
  ProviderRegistry,
  WikiTreeProvider,
  getThreadsForPerson,
} from '@ancstra/research';
import type { PersonDetail, PersonListItem } from '@ancstra/shared';
import { assemblePersonDetail } from '@/lib/queries';
import { fetchActiveMemberships } from '@/lib/auth/active-memberships';
import { McpToolError, openFamily } from '../auth';
import { runTool } from '../tool-kit';
import { familyArg, READ_ONLY } from './shared';

const LIVING = 'Living person';

/** FTS5 treats quotes, colons, stars etc. as syntax; keep letters, digits, spaces. */
export function ftsSafe(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || undefined;
}

function relative(p: PersonListItem) {
  if (p.isLiving) return { id: p.id, name: LIVING, living: true };
  return {
    id: p.id,
    name: `${p.givenName} ${p.surname}`.trim(),
    birth: p.birthDate ?? null,
    death: p.deathDate ?? null,
  };
}

/** Same privacy rule as the in-app assistant: living persons are reduced to an id. */
export function personForClaude(p: PersonDetail) {
  const relatives = {
    parents: p.parents.map(relative),
    spouses: p.spouses.map(relative),
    children: p.children.map(relative),
    siblings: p.siblings.map(relative),
  };
  if (p.isLiving) {
    return { id: p.id, name: LIVING, living: true, ...relatives };
  }
  return {
    id: p.id,
    name: [p.prefix, p.givenName, p.surname, p.suffix].filter(Boolean).join(' '),
    sex: p.sex,
    notes: p.notes,
    events: p.events.map((e) => ({
      type: e.eventType,
      date: e.dateOriginal,
      modifier: e.dateModifier,
      place: e.placeText,
      description: e.description,
    })),
    ...relatives,
  };
}

export function registerTreeTools(server: McpServer) {
  server.registerTool(
    'list_families',
    {
      title: 'List families',
      description: 'Families (trees) this account belongs to, with your role in each and what this token may do.',
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    runTool('list_families', async (_input: Record<string, unknown>, { centralDb, caller }) => {
      const memberships = await fetchActiveMemberships(centralDb, caller.userId);
      return {
        families: memberships.map((m) => ({ id: m.familyId, name: m.familyName, role: m.role })),
        tokenScopes: caller.scopes,
      };
    }),
  );

  server.registerTool(
    'search_people',
    {
      title: 'Search people in the tree',
      description:
        'Find people already in the family tree. Always run this before saving new research so findings attach to the right person and duplicates are avoided. Returns at most 10 matches; living people are shown only as an id.',
      inputSchema: z.object({
        family: familyArg,
        given_name: z.string().max(100).optional(),
        surname: z.string().max(100).optional(),
        birth_year: z.number().int().min(1000).max(2100).optional(),
        birth_place: z.string().max(200).optional(),
        query: z.string().max(200).optional().describe('Free text across names.'),
      }),
      annotations: READ_ONLY,
    },
    runTool('search_people', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'tree:view');
      const params = {
        givenName: ftsSafe(input.given_name),
        surname: ftsSafe(input.surname),
        query: ftsSafe(input.query),
        birthYear: input.birth_year,
        birthPlace: input.birth_place?.trim() || undefined,
      };
      if (!params.givenName && !params.surname && !params.query && !params.birthYear && !params.birthPlace) {
        throw new McpToolError('Give at least one of given_name, surname, query, birth_year or birth_place.');
      }
      const people = await executeSearchLocalTree(fam.db, params);
      return {
        family: fam.familyName,
        people: people.map((p) => (p.name === 'Living Person' ? { id: p.id, name: LIVING, living: true } : p)),
      };
    }),
  );

  server.registerTool(
    'get_person',
    {
      title: 'Get a person',
      description:
        'One person from the tree: names, events with original date text and places, parents, spouses, children, siblings, and research threads that touched them.',
      inputSchema: z.object({ family: familyArg, person_id: z.string().min(1) }),
      annotations: READ_ONLY,
    },
    runTool('get_person', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'tree:view');
      const person = await assemblePersonDetail(fam.db, input.person_id);
      if (!person) throw new McpToolError(`No person ${input.person_id} in ${fam.familyName}.`);
      const threads = person.isLiving ? [] : await getThreadsForPerson(fam.db, person.id);
      return {
        ...personForClaude(person),
        researchThreads: threads.map((t) => ({ id: t.id, title: t.title, status: t.status })),
      };
    }),
  );

  server.registerTool(
    'find_research_gaps',
    {
      title: 'Find research gaps',
      description:
        'People missing a birth date, death date, parents or any source. With person_id, walks that person\'s ancestors; without it, scans up to 200 people. Living people are left out.',
      inputSchema: z.object({
        family: familyArg,
        person_id: z.string().optional(),
        max_generations: z.number().int().min(1).max(10).default(5),
      }),
      annotations: READ_ONLY,
    },
    runTool('find_research_gaps', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'tree:view');
      const gaps = await executeAnalyzeTreeGaps(fam.db, input.person_id, input.max_generations);
      const ids = [...new Set(gaps.map((g) => g.personId))];
      const living = ids.length === 0 ? [] : await fam.db
        .select({ id: persons.id })
        .from(persons)
        .where(and(inArray(persons.id, ids), eq(persons.isLiving, true)))
        .all();
      const livingIds = new Set(living.map((r) => r.id));
      return {
        gaps: gaps
          .filter((g) => !livingIds.has(g.personId))
          .map(({ personId, personName, gapType, priority }) => ({ personId, personName, gapType, priority })),
      };
    }),
  );

  server.registerTool(
    'search_record_archives',
    {
      title: 'Search record archives',
      description:
        'Query genealogy archives your own web search does not index well: US National Archives catalog (nara), Chronicling America historic newspapers 1756-1963 (chronicling_america) and WikiTree (wikitree). Results are leads; save the ones you rely on with save_source.',
      inputSchema: z.object({
        family: familyArg,
        query: z.string().min(2).max(200),
        providers: z.array(z.enum(['nara', 'chronicling_america', 'wikitree'])).optional(),
        max_results: z.number().int().min(1).max(25).default(10),
      }),
      annotations: { ...READ_ONLY, openWorldHint: true },
    },
    runTool('search_record_archives', async (input, { centralDb, caller }) => {
      await openFamily(centralDb, caller, input.family, 'ai:research');
      const registry = new ProviderRegistry();
      registry.register(new NARAProvider());
      registry.register(new ChroniclingAmericaProvider());
      registry.register(new WikiTreeProvider());
      return executeSearchWeb(registry, {
        query: input.query,
        providers: input.providers,
        maxResults: input.max_results,
      });
    }),
  );
}
