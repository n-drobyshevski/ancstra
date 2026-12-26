import { tool } from 'ai';
import { z } from 'zod/v3';

export interface SuggestedSearch {
  query: string;
  /** Pass to searchWeb as `providers`; absent for an ordinary web search. */
  providers?: string[];
  /** When the family last ran this search, and what came of it. */
  lastSearched?: { on: string; outcome: string };
}

/** Searches worth making for one person. `suggest` knows their names, places and search log. */
export function createSuggestSearchesTool(suggest: (personId: string) => Promise<SuggestedSearch[] | null>) {
  return tool({
    description:
      'Suggest web searches for a person in the tree, best first: spellings of the surname with the places and years of their life. Each says whether the family has already run it.',
    inputSchema: z.object({ personId: z.string().describe('The person ID to suggest searches for') }),
    execute: async ({ personId }) => {
      const suggestions = await suggest(personId);
      if (!suggestions) return { error: 'This person is not in the tree.' };
      return suggestions.length > 0 ? { suggestions } : { suggestions, note: 'No searches: the person may be living, or has no surname.' };
    },
  });
}
