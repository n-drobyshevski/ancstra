import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { executeAnalyzeTreeGaps, executeSearchLocalTree } from '@ancstra/ai';
import {
  ChroniclingAmericaProvider,
  DomainSearchProvider,
  NARAProvider,
  WikiTreeProvider,
  createWebSearchAdapter,
  getThreadsForPerson,
  searchArchives,
} from '@ancstra/research';
import type { FamilyDatabase } from '@ancstra/db';
import type { SearchProvider } from '@ancstra/research';
import type { PersonDetail, PersonListItem } from '@ancstra/shared';
import { assemblePersonDetail } from '@/lib/queries';
import { fetchActiveMemberships } from '@/lib/auth/active-memberships';
import { listPersonPhotos } from '@/lib/photos/service';
import { McpToolError, openFamily } from '../auth';
import { runTool } from '../tool-kit';
import { familyArg, READ_ONLY } from './shared';
import { livingPersonIds, maskPerson, notOursForClaude } from '../privacy';

/** FTS5 treats quotes, colons, stars etc. as syntax; keep letters, digits, spaces. */
export function ftsSafe(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || undefined;
}

function relative(p: PersonListItem) {
  if (p.isLiving) return maskPerson(p);
  return {
    ...maskPerson(p),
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
  const mark = p.ruledOut
    ? { notOurs: notOursForClaude({ notOurs: p.ruledOut }, p.isLiving) }
    : p.unconfirmed ? { unconfirmed: true } : {};
  if (p.isLiving) {
    return { ...maskPerson(p), version: p.version, ...mark, ...relatives };
  }
  return {
    id: p.id,
    version: p.version,
    name: [p.prefix, p.givenName, p.surname, p.suffix].filter(Boolean).join(' '),
    sex: p.sex,
    ...mark,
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

/** Research gaps of a person's ancestors (or of the tree), with living people left out. */
export async function gapsForClaude(db: FamilyDatabase, personId: string | undefined, maxGenerations: number) {
  const gaps = await executeAnalyzeTreeGaps(db, personId, maxGenerations);
  const livingIds = await livingPersonIds(db, gaps.map((g) => g.personId));
  return gaps
    .filter((g) => !livingIds.has(g.personId))
    .map(({ personId: id, personName, gapType, priority }) => ({ personId: id, personName, gapType, priority }));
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
        'Find people in the family tree. Always run this before saving new research, so findings attach to the right person. notOurs: the user ruled them out; never add them again. At most 10; living people only as an id.',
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
        people: people.map(({ isLiving, notOurs, ...p }) => ({
          ...(isLiving ? maskPerson({ id: p.id, isLiving }) : p),
          ...(notOurs ? { notOurs: notOursForClaude({ notOurs }, isLiving) } : {}),
        })),
      };
    }),
  );

  server.registerTool(
    'get_person',
    {
      title: 'Get a person',
      description:
        'One person from the tree: names, events with original date text and places, parents, spouses, children, siblings, how many photos they have, and research threads that touched them. unconfirmed: not yet shown to belong to the family.',
      inputSchema: z.object({ family: familyArg, person_id: z.string().min(1) }),
      annotations: READ_ONLY,
    },
    runTool('get_person', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'tree:view');
      const person = await assemblePersonDetail(fam.db, input.person_id);
      if (!person) throw new McpToolError(`No person ${input.person_id} in ${fam.familyName}.`);
      const threads = person.isLiving ? [] : await getThreadsForPerson(fam.db, person.id);
      const photos = await listPersonPhotos(fam.db, person.id, { ...fam, centralDb });
      return {
        ...personForClaude(person),
        photoCount: photos.length,
        researchThreads: threads.map((t) => ({ id: t.id, title: t.title, status: t.status })),
      };
    }),
  );

  server.registerTool(
    'find_research_gaps',
    {
      title: 'Find research gaps',
      description:
        'People missing a birth date, death date, parents or any source. With person_id, walks that person\'s ancestors; without it, scans up to 200 people. Living people are left out, and without person_id unconfirmed ones too.',
      inputSchema: z.object({
        family: familyArg,
        person_id: z.string().optional(),
        max_generations: z.number().int().min(1).max(10).default(5),
      }),
      annotations: READ_ONLY,
    },
    runTool('find_research_gaps', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'tree:view');
      return { gaps: await gapsForClaude(fam.db, input.person_id, input.max_generations) };
    }),
  );

  server.registerTool(
    'search_record_archives',
    {
      title: 'Search record archives',
      description:
        'Query record archives directly: US National Archives (nara), Chronicling America newspapers 1756-1963 (chronicling_america), WikiTree (wikitree), and genealogy forums and memory books (domain_search). Each source answers found, empty, unavailable (could not ask, which is not the same as empty) or manual: a database the app may not query, for which region plus given_name and surname return a prefilled URL to open yourself. surname_variants are spellings you supply, at most 3; none are generated. Results are leads; save the ones you rely on with save_source.',
      inputSchema: z.object({
        family: familyArg,
        query: z.string().min(2).max(200),
        given_name: z.string().max(80).optional(),
        surname: z.string().max(80).optional(),
        birth_year: z.number().int().min(1000).max(2100).optional(),
        place: z.string().max(120).optional(),
        region: z.enum(['by-lt', 'ru-ua', 'pl', 'global']).optional(),
        surname_variants: z.array(z.string().min(1).max(80)).max(10).optional(),
        providers: z.array(z.enum(['nara', 'chronicling_america', 'wikitree', 'domain_search'])).optional(),
        max_results: z.number().int().min(1).max(25).default(10),
      }),
      annotations: { ...READ_ONLY, openWorldHint: true },
    },
    runTool('search_record_archives', async (input, { centralDb, caller }) => {
      await openFamily(centralDb, caller, input.family, 'ai:research');
      const providers: SearchProvider[] = [
        new NARAProvider(),
        new ChroniclingAmericaProvider(),
        new WikiTreeProvider(),
      ];
      const adapter = createWebSearchAdapter();
      if (adapter) providers.push(new DomainSearchProvider(adapter));
      return searchArchives(providers, {
        query: input.query,
        givenName: input.given_name,
        surname: input.surname,
        birthYear: input.birth_year,
        place: input.place,
        region: input.region,
        surnameVariants: input.surname_variants,
        providers: input.providers,
        maxResults: input.max_results,
      });
    }),
  );
}
