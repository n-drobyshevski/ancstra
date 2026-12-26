import type { McpServer } from '@modelcontextprotocol/server';
import { revalidateTag } from 'next/cache';
import { z } from 'zod';
import { eq, isNotNull } from 'drizzle-orm';
import { researchItems, researchThreads, withFamilyTransaction, type FamilyDatabase } from '@ancstra/db';
import { SEARCH_OUTCOMES, SEARCH_PROVIDER_KINDS } from '@ancstra/db/vocab';
import { createWebSearchAdapter, searchWeb } from '@ancstra/research';
import { insertSearchAttempt, listSearchAttempts, type SearchAttemptRow } from '@/lib/research/search-attempts';
import { CreateSearchAttemptSchema } from '@/lib/validators/search-attempts';
import { McpToolError, openFamily } from '../auth';
import { runTool } from '../tool-kit';
import { nothingSaved } from './evidence';
import { assertPersons } from './research';
import { ADDITIVE, READ_ONLY, assertThread, familyArg, logThreadEvent, threadArg } from './shared';
import { searchLogView } from './views';

const MAX_QUERIES = 5;
const MAX_SITES = 5;
/** Each query is sent once per site. More at a time gets the server blocked by the search engines. */
const MAX_REQUESTS = 10;
const SNIPPET_CHARS = 300;
const SEARCH_LOG_FETCH = 500;

/** The person a search is about: the one given, else the one the thread was started for. */
async function subjectOf(db: FamilyDatabase, personId: string | undefined, threadId: string | undefined) {
  await assertThread(db, threadId);
  if (personId || !threadId) return personId;
  const thread = await db
    .select({ seedPersonId: researchThreads.seedPersonId })
    .from(researchThreads)
    .where(eq(researchThreads.id, threadId))
    .get();
  return thread?.seedPersonId ?? undefined;
}

/** The same page under http/https, with or without www, a trailing slash or a #fragment. */
export function pageKey(url: string): string {
  return url.trim().replace(/^https?:\/\/(www\.)?/i, '').replace(/#.*$/, '').replace(/\/$/, '');
}

/** A query for comparing with the log, whatever the case, quotes and spacing: people log loosely. */
export function queryKey(query: string): string {
  return query.toLowerCase().replace(/["'«»“”„]/g, '').replace(/\s+/g, ' ').trim();
}

/** What the engine sees. Quotes stay: with and without them it returns different pages. */
function sentKey(query: string): string {
  return query.toLowerCase().replace(/[«»“”„]/g, '"').replace(/\s+/g, ' ').trim();
}

const siteArg = z
  .string()
  .trim()
  .regex(/^([a-z0-9-]+\.)+[a-z0-9-]{2,}$/i, 'A host name such as "forum.vgd.ru", without https:// or a path.');

function registerWebSearch(server: McpServer) {
  server.registerTool(
    'search_web',
    {
      title: 'Search the web',
      description:
        `Web search through Ancstra's own search server. It asks Yandex, so use it for Russian, Belarusian, Ukrainian and Polish queries, where your own web search is thin, and for genealogy forums (sites). Send all spelling variants of one search together: up to ${MAX_QUERIES} queries per call, merged into one list of pages. Each result says which queries found it and, in savedSourceIds, whether the page is already saved. With person_id or thread_id, a query already in the search log comes back with loggedBefore. Status "unavailable" means the engines refused: that is not an empty result, so do not log it as negative. Nothing is saved or logged: record what you searched with log_search.`,
      inputSchema: z.object({
        family: familyArg,
        queries: z
          .array(z.string().trim().min(2).max(300))
          .min(1)
          .max(MAX_QUERIES)
          .describe('Search terms, one spelling or angle each, e.g. ["\"Ковалевский\" Игуменский уезд", "\"Кавалеўскі\" Ігуменскі павет"]. Put the surname in quotes, or the engine may leave it out.'),
        sites: z
          .array(siteArg)
          .max(MAX_SITES)
          .optional()
          .describe(`Only these hosts and their subdomains. Each query is sent once per site; queries × sites is at most ${MAX_REQUESTS}.`),
        language: z.enum(['ru', 'be', 'uk', 'pl', 'lt', 'de', 'en']).optional().describe('Language of the results. Default: Russian for Cyrillic queries.'),
        max_results: z.number().int().min(1).max(20).default(10).describe('Per query.'),
        person_id: z.string().optional().describe('Tree person the search is about.'),
        thread_id: threadArg,
      }),
      annotations: { ...READ_ONLY, openWorldHint: true },
    },
    runTool('search_web', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      const personId = await subjectOf(fam.db, input.person_id, input.thread_id);
      if (personId) await assertPersons(fam.db, [personId]);
      const queries = input.queries.filter((q, i, all) => all.findIndex((other) => sentKey(other) === sentKey(q)) === i);
      const sites = [...new Set(input.sites?.map((s) => s.toLowerCase()))];
      if (queries.length * Math.max(sites.length, 1) > MAX_REQUESTS) {
        throw new McpToolError(`${queries.length} queries on ${sites.length} sites is too many for one call: queries × sites may be at most ${MAX_REQUESTS}.`);
      }
      const adapter = createWebSearchAdapter();
      if (!adapter) throw new McpToolError('This server has no web search set up. Use your own web search.');

      const log = personId ? (await listSearchAttempts(fam.db, { personId, limit: SEARCH_LOG_FETCH })).items : [];
      const saved = new Map<string, string[]>();
      for (const row of await fam.db.select({ id: researchItems.id, url: researchItems.url }).from(researchItems).where(isNotNull(researchItems.url)).all()) {
        const key = pageKey(row.url!);
        saved.set(key, [...(saved.get(key) ?? []), row.id]);
      }

      const pages = new Map<string, { title: string; url: string; snippet: string; foundBy: number[]; savedSourceIds?: string[] }>();
      const searches = [];
      // One query after another, to go easy on the engines.
      for (const [i, query] of queries.entries()) {
        const before = log.filter((a) => a.query && queryKey(a.query) === queryKey(query));
        const search = {
          n: i + 1,
          query,
          ...(before.length ? { loggedBefore: searchLogView({ items: before.slice(0, 3), hasMore: false }).items } : {}),
        };
        try {
          const rows = await searchWeb(adapter, { query, limit: input.max_results, sites, language: input.language });
          for (const row of rows) {
            const key = pageKey(row.url);
            const page = pages.get(key);
            if (page) {
              page.foundBy.push(i + 1);
              continue;
            }
            pages.set(key, {
              title: row.title,
              url: row.url,
              snippet: row.snippet.slice(0, SNIPPET_CHARS),
              foundBy: [i + 1],
              ...(saved.has(key) ? { savedSourceIds: saved.get(key) } : {}),
            });
          }
          searches.push({ ...search, status: rows.length ? 'found' : 'empty', count: rows.length });
        } catch (err) {
          searches.push({ ...search, status: 'unavailable', reason: (err as Error).message });
        }
      }
      return { searches, results: [...pages.values()] };
    }),
  );
}

function registerLogSearch(server: McpServer) {
  server.registerTool(
    'log_search',
    {
      title: 'Log searches',
      description:
        'Record searches you ran in the person\'s search log, so nobody repeats them. Log every search, including the ones that found nothing, with the query exactly as you ran it; send them together after a round of searching rather than one call each. Give person_id, or a thread_id whose thread was started for a person. All entries are checked first and saved together or not at all.',
      inputSchema: z.object({
        family: familyArg,
        person_id: z.string().optional().describe('Tree person the searches were about. Defaults to the thread\'s person.'),
        thread_id: threadArg,
        searches: z
          .array(
            z.object({
              source: z.enum(SEARCH_PROVIDER_KINDS).describe('Kind of place searched; use "archive", "library", "family" or "other" with source_label for anything else.'),
              source_label: z.string().min(1).max(200).optional().describe('Name of the site or archive, e.g. "Testville State Archive" or "Web search".'),
              query: z.string().max(1000).optional().describe('The search terms exactly as run.'),
              outcome: z.enum(SEARCH_OUTCOMES),
              notes: z.string().max(2000).optional().describe('What you saw. Required for negative or inconclusive outcomes.'),
              research_item_id: z.uuid().optional().describe('Saved source this search produced (from save_source).'),
              searched_at: z.string().optional().describe('When it was run (ISO date or datetime). Defaults to now.'),
            }),
          )
          .min(1)
          .max(20),
      }),
      annotations: ADDITIVE,
    },
    runTool('log_search', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      const personId = await subjectOf(fam.db, input.person_id, input.thread_id);
      if (!personId) {
        throw new McpToolError('Say which person the searches were about: pass person_id (this thread has no person of its own).');
      }
      await assertPersons(fam.db, [personId]);
      const parsed = input.searches.map((s) =>
        CreateSearchAttemptSchema.safeParse({
          threadId: input.thread_id ?? null,
          researchItemId: s.research_item_id ?? null,
          providerKind: s.source,
          providerLabel: s.source_label ?? null,
          query: s.query ?? null,
          searchedAt: s.searched_at ?? new Date(),
          outcome: s.outcome,
          notes: s.notes ?? null,
        }));
      const problems = parsed.flatMap((p, i) =>
        p.success ? [] : p.error.issues.map((issue) => `searches[${i}].${issue.path.join('.') || 'input'}: ${issue.message}`));
      if (problems.length > 0) nothingSaved(problems);

      const rows = await withFamilyTransaction(fam.db, async (tx) => {
        const out: SearchAttemptRow[] = [];
        for (const p of parsed) out.push(await insertSearchAttempt(tx, { personId, userId: caller.userId, data: p.data! }));
        return out;
      });
      revalidateTag(`search-attempts:person:${personId}`, 'max');
      for (const row of rows) {
        await logThreadEvent(fam.db, input.thread_id, {
          eventType: 'note_added',
          actorId: caller.userId,
          personId,
          researchItemId: row.researchItemId ?? undefined,
          reason: `Searched ${row.providerLabel ?? row.providerKind}: ${row.outcome}`,
          payload: { via: 'mcp', kind: 'search_logged', searchAttemptId: row.id },
        });
      }
      return { personId, logged: rows.map((r) => ({ id: r.id, query: r.query, outcome: r.outcome })) };
    }),
  );
}

export function registerSearchTools(server: McpServer) {
  registerWebSearch(server);
  registerLogSearch(server);
}
