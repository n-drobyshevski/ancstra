import type { McpServer } from '@modelcontextprotocol/server';
import { registerTreeTools } from './tools/tree';
import { registerBriefTool } from './tools/brief';
import { registerSearchTools } from './tools/searches';
import { registerResearchTools } from './tools/research';
import { registerPromoteTools } from './tools/promote';
import { registerAcceptRelationshipTool } from './tools/accept-relationship';
import { registerResearchReadTools } from './tools/research-read';
import { registerResearchCorrectTools } from './tools/research-correct';
import { registerFamilyGroupTool } from './tools/family-group';
import { registerCandidateTools } from './tools/candidates';
import { registerReviewTools } from './tools/review';
import { registerReportTool } from './tools/report';
import { registerTreeEditTools } from './tools/tree-edit';
import { registerTreeGroupTools } from './tools/tree-groups';
import { registerTreeLayoutTools } from './tools/tree-layout';
import { registerMapTools } from './tools/map';
import { registerPersonEditTools, registerPersonMergeTool } from './tools/person-edit';
import { registerPhotoTools } from './tools/photos';

/**
 * Sent to the client on initialize. Short on purpose: the rules that matter
 * are also enforced by the tools themselves.
 */
export const MCP_INSTRUCTIONS = `Ancstra holds the user's family tree and their genealogy research. Use these tools to read the tree, to find records and to save what you find.

1. Start with get_research_brief: without an id it lists what is open in the family; with a person_id, thread_id or factsheet_id (search_people finds the id) it says what is known, searched and missing. For a multi-step question, start_thread and pass thread_id to every later call.
2. Search: search_web for Russian, Belarusian, Ukrainian and Polish queries and for forums, with all spellings in one call; your own web search for the rest; get_research_links for databases that search engines do not see; search_record_archives. After a round, one log_search call lists every query, also the empty ones, so nobody repeats them.
3. save_source for every page or record you rely on, with an exact excerpt. A fact without a saved source cannot be recorded.
4. add_facts: one claim per fact, in the source's own wording, each with a quote. Mark inferences, and kinship guessed from a patronymic, "low". A document that lists several people: save_family_group.
5. build_factsheet and link_factsheets for people not yet in the tree; propose_relationship for two people already in it. Run review_factsheet before marking a factsheet ready. Never promote_factsheet or accept_relationship (adds a proposed relationship to the tree) unless the user asked in this conversation.
6. Tree changes (update_person, add_photo, merge_people, import_gedcom, create_family, undo_batch, and tree groups, the frames on the canvas) only when the user asked for them, with a preview first. update_tree_layout moves, reorders and colours the cards or runs auto layout: also only when asked, but without a preview, since undo_batch takes it back. The family map shows events by place: get_map reads it (with person_id, one person's path), look_up_places finds coordinates, set_map_pins and save_map_area put places and districts on it, only when the user asked. Everything else writes only to the research layer.
7. Living people are shown only as an id. Do not research them.
8. Skills hold the detail: open-work (no specific question), research-question, record-web-search, ancstra-genealogy (names, places, sources), factsheet-builder, record-list-extraction, evidence-review, archive-request. When you finish, report what you saved with the ids, what conflicts remain, and what you could not verify.`;

export function registerAncstraMcp(server: McpServer) {
  registerTreeTools(server);
  registerSearchTools(server);
  registerResearchTools(server);
  registerResearchReadTools(server);
  registerBriefTool(server);
  registerResearchCorrectTools(server);
  registerFamilyGroupTool(server);
  registerCandidateTools(server);
  registerReviewTools(server);
  registerReportTool(server);
  registerPromoteTools(server);
  registerAcceptRelationshipTool(server);
  registerTreeEditTools(server);
  registerPersonEditTools(server);
  registerPersonMergeTool(server);
  registerPhotoTools(server);
  registerTreeGroupTools(server);
  registerTreeLayoutTools(server);
  registerMapTools(server);
}
