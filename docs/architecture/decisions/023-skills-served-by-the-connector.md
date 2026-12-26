# ADR-023: Skills Served by the Connector, and Web Search Through It

**Status:** Accepted
**Date:** 2026-12-26
**Builds on:** [ADR-019](019-mcp-server-personal-tokens.md), [ADR-021](021-mcp-tree-edit-scope.md)

## Context

The skills in `/skills` tell Claude how to use the connector: the order of
work, how names vary, when to stop. People installed them by zipping a folder
and uploading it. An uploaded copy stays as it is while the tools change, and
three of the six skills had a description that was invalid YAML, which nobody
noticed.

Claude also searched for records with its own web search only. That search is
thin for Russian and Belarusian pages, where most of the useful results are.
The app has a search server (SearXNG) whose Yandex engine answers such queries.

## Decision

### The connector serves the skills

The MCP endpoint declares the skills extension
(`io.modelcontextprotocol/skills`, SEP-2640) and serves every skill in
`/skills`. A client that supports the extension lists them as soon as the
connector is added; other clients ignore it, and the zip upload still works.

- `apps/web/lib/mcp/skills.ts` reads the files into the bundle with
  `import.meta.glob` when the app is built, so the running app does not depend
  on the folder. A rule in `next.config.ts` loads `*.md?raw` as text.
- `README.md` and `tests.md` are for people and are not served.
- A skill that does not load is left out and logged; it does not take the
  connector down. The test suite loads all of them strictly and checks that
  they name only tools and arguments that exist.
- Skills are the same for every user and hold no family data.

### `search_web`

A read-only tool that sends up to five queries to the app's search server and
merges the pages. It marks pages that are saved already and queries that are
in the search log. It is limited to ten requests per call (queries × sites),
because search engines block a server that asks too much at once. When every
engine refuses, the status is `unavailable`, never an empty result.

It refuses a search about a living person (`person_id`, or the thread's
person). It cannot tell whether a free-text query names one; the skills and
the instructions say not to.

### Fewer calls for the same work

- `log_search` takes up to twenty searches and saves all of them or none.
- `get_research_brief` without an id lists what is open in the family.
- `resolve_conflict` without a factsheet settles facts about a tree person.
- `promote_factsheet` links a new person to relatives who are in the tree, as
  the app does. `undo_batch` restores the families of those relatives.

The tool list is part of every conversation, so descriptions say what a tool
does, how to call it and what comes back; procedures belong in the skills. A
test keeps the list under 75,000 characters (70,000 until the map tools of
ADR-025 were added on 2026-12-26).

## Consequences

- Changing a skill is a code change: it goes live with the next deploy.
- `log_search` changed its input. Uploaded copies of the old skills describe
  the old form; the tool's schema tells Claude the new one, but the old copies
  should be removed.
- Queries go from the app's server to outside search engines.
- The SDK marks parts of the skills extension as experimental, so an SDK
  update may need a change in `skills.ts` or the route.
