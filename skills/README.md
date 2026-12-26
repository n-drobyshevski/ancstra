# Ancstra skills

Claude skills for the Ancstra connector.

The connector serves them itself ([ADR-023](../docs/architecture/decisions/023-skills-served-by-the-connector.md)): a client that supports skills over MCP, such as Claude Code, lists them once the connector is added and always has the current version. In a client that does not show them, zip a folder (`cd skills && zip -r research-question.zip research-question`) and upload it under Settings → Capabilities → Skills. Remove uploaded copies where the served ones appear: an old copy competes with the current one.

| Skill | Use it for |
|---|---|
| [open-work](open-work/README.md) | No specific question: what is open, and closing it |
| [research-question](research-question/README.md) | The research workflow, from question to written answer |
| [record-web-search](record-web-search/README.md) | Searching the web and archives in few calls |
| [ancstra-genealogy](ancstra-genealogy/README.md) | Names, places and sources for Eastern European research; tree editing rules |
| [factsheet-builder](factsheet-builder/README.md) | One source into factsheets with quoted facts |
| [record-list-extraction](record-list-extraction/README.md) | Revision, szlachta and household lists into one family group |
| [evidence-review](evidence-review/README.md) | Re-checking saved evidence; the weakest link |
| [archive-request](archive-request/README.md) | Drafting a letter to an archive |

## Changing a skill

- `SKILL.md` and the `.md` files in `reference/` are served; `README.md` and `tests.md` are not. The files are read into the app when it is built, so a change goes live with the next deploy.
- Put the `description` in double quotes: an unquoted one that contains `: ` is invalid YAML, and the skill is skipped.
- `apps/web/__tests__/mcp/skills.test.ts` checks that every skill loads and only names tools that exist.
