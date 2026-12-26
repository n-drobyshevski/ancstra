import { SkillsExtension, memorySkillFiles, type SkillCatalog, type SkillCatalogOptions } from '@modelcontextprotocol/server/ext/skills';

/**
 * The skills in `/skills`, served by the connector itself (ADR-023), so that a
 * client that supports skills over MCP needs no upload and never has an old
 * copy. Read into the bundle at build time: the deployed app does not have to
 * find the folder. `README.md` and `tests.md` are for people and stay out (by
 * naming what goes in: Turbopack and Vite read exclusion patterns differently).
 */
const files = import.meta.glob<string>(['../../../../skills/*/SKILL.md', '../../../../skills/*/reference/**/*.md'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** `skill-name/SKILL.md`, `skill-name/reference/x.md` → text. */
export const SKILL_FILES: Record<string, string> = Object.fromEntries(
  Object.entries(files).map(([path, text]) => [path.slice(path.indexOf('/skills/') + '/skills/'.length), text]),
);

export function loadSkillCatalog(options?: SkillCatalogOptions): Promise<SkillCatalog> {
  return SkillsExtension.load(memorySkillFiles(SKILL_FILES), options);
}

let catalog: Promise<SkillCatalog> | undefined;

/** One catalog for every request. A broken skill is left out and logged; the tests load them all strictly. */
export function skillCatalog(): Promise<SkillCatalog> {
  catalog ??= loadSkillCatalog({ onWarning: (w) => console.warn('[mcp/skills]', w) });
  return catalog;
}
