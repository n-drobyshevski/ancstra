import type { McpServer } from '@modelcontextprotocol/server';
import { registerTreeTools } from './tools/tree';
import { registerBriefTool } from './tools/brief';
import { registerResearchTools } from './tools/research';
import { registerPromoteTools } from './tools/promote';
import { registerResearchReadTools } from './tools/research-read';
import { registerResearchCorrectTools } from './tools/research-correct';
import { registerFamilyGroupTool } from './tools/family-group';
import { registerCandidateTools } from './tools/candidates';
import { registerReviewTools } from './tools/review';
import { registerReportTool } from './tools/report';
import { registerTreeEditTools } from './tools/tree-edit';
import { registerPersonEditTools, registerPersonMergeTool } from './tools/person-edit';

/**
 * Sent to the client on initialize. Short on purpose: the rules that matter
 * are also enforced by the tools themselves.
 */
export const MCP_INSTRUCTIONS = `Ancstra holds the user's family tree and their genealogy research. Use your own web search to find records; use these tools to read the tree and to save what you find.

How to work:
1. Start with get_research_brief (person_id, thread_id or factsheet_id): what is known, what is open, what was already searched and what is not. Without an id, find the person with search_people first. After every search call log_search, including when nothing was found. For a multi-step question, start_thread and pass thread_id to later calls. For records your own web search does not find, especially Eastern European archives, call get_research_links with the person_id and work through the relevant URLs.
2. Save every page or record you rely on with save_source, with an exact excerpt. A fact without a saved source cannot be recorded.
3. add_facts: one claim per fact, in the source's own wording for dates and places. Mark inferences and weak matches "low". Do not fill gaps with guesses.
4. For someone not yet in the tree, group the facts with build_factsheet and link relatives with link_factsheets. When one document lists several related people (a household, a family list, a metric record with parents), save_family_group saves the source, people, facts and links in one call. For two people already in the tree, use propose_relationship.
5. Before marking a factsheet ready, run review_factsheet: build_factsheet with ready=true refuses while blocking issues remain (check_only=true shows them without writing). suggest_links and get_family_group help connect and review relatives; export_report writes up a thread.
6. Do not call promote_factsheet unless the user asked in this conversation to add the person to the tree. Otherwise mark the factsheet ready and stop; the user reviews it in Ancstra.

Living people are shown only as an id. Do not research them.
When you finish, report what you saved with the ids, what conflicts remain, and what you could not verify.`;

export function registerAncstraMcp(server: McpServer) {
  registerTreeTools(server);
  registerResearchTools(server);
  registerResearchReadTools(server);
  registerBriefTool(server);
  registerResearchCorrectTools(server);
  registerFamilyGroupTool(server);
  registerCandidateTools(server);
  registerReviewTools(server);
  registerReportTool(server);
  registerPromoteTools(server);
  registerTreeEditTools(server);
  registerPersonEditTools(server);
  registerPersonMergeTool(server);
}
