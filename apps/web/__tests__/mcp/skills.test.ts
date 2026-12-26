/** The skills in /skills, as the connector serves them. */
import { describe, it, expect } from 'vitest';
import { SKILL_FILES, loadSkillCatalog } from '@/lib/mcp/skills';
import { MCP_INSTRUCTIONS } from '@/lib/mcp/server';
import { setupMcpFamily, seedToken, rpc } from './harness';

const mcp = setupMcpFamily({ familyName: 'Skilled', tmpPrefix: 'ancstra-mcp-skills-' });

describe('served skills', () => {
  it('loads every skill in the folder, without the files meant for people', async () => {
    const catalog = await loadSkillCatalog({ strict: true });
    const names = catalog.entries.map((s) => s.frontmatter.name).sort();
    expect(names).toEqual([
      'ancstra-genealogy', 'archive-request', 'evidence-review', 'factsheet-builder', 'open-work', 'record-list-extraction',
      'record-web-search', 'research-question',
    ]);
    expect(Object.keys(SKILL_FILES).filter((f) => /README|tests/.test(f))).toEqual([]);
    expect(Object.keys(SKILL_FILES)).toContain('ancstra-genealogy/reference/gomel-region.md');
    // The client is told about each of them.
    for (const name of names) expect(MCP_INSTRUCTIONS).toContain(name);
  });

  it('is listed to a connected client, and a skill can be read', async () => {
    const token = await seedToken(mcp, ['research']);
    const init = await rpc(token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(init.body.result.capabilities.extensions).toHaveProperty('io.modelcontextprotocol/skills');
    const list = await rpc(token, 'skills/list');
    expect(list.body.result.skills).toHaveLength(8);
    const read = await rpc(token, 'resources/read', { uri: 'skill://open-work/SKILL.md' });
    expect(read.body.result.contents[0].text).toContain('# Open work');
    // No token, no skills.
    expect((await rpc(null, 'skills/list')).status).toBe(401);
  });

  it('names only tools and arguments that exist', async () => {
    const token = await seedToken(mcp, ['research']);
    const tools = (await rpc(token, 'tools/list')).body.result.tools as Array<{ name: string; inputSchema: object }>;
    const known = new Set([...tools.map((t) => t.name), ...JSON.stringify(tools).match(/[a-z]+(?:_[a-z0-9]+)+/g)!]);
    const unknown = Object.entries(SKILL_FILES).flatMap(([file, text]) =>
      [...text.matchAll(/`([a-z]+(?:_[a-z0-9]+)+)`/g)].flatMap(([, word]) => (known.has(word) ? [] : [`${file}: ${word}`])));
    expect(unknown).toEqual([]);
  });
});
