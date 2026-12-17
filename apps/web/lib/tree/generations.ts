import type { TreeData } from '@ancstra/shared';

/**
 * Generation of every person reachable from `homeId`, relative to the home
 * person: parents are -1, children +1, partners share a generation.
 * Computed from family links, not screen positions, so labels stay right
 * after cards are dragged. Breadth-first, so when a pedigree collapse gives
 * someone two possible generations the one nearest the home person wins.
 */
export function computeGenerations(data: TreeData, homeId: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!data.persons.some((p) => p.id === homeId)) return out;

  const familiesById = new Map(data.families.map((f) => [f.id, f]));
  const childFamilies = new Map<string, string[]>(); // person → families they are a child of
  const childrenOf = new Map<string, string[]>(); // family → child ids
  for (const cl of data.childLinks) {
    (childFamilies.get(cl.personId) ?? childFamilies.set(cl.personId, []).get(cl.personId)!).push(cl.familyId);
    (childrenOf.get(cl.familyId) ?? childrenOf.set(cl.familyId, []).get(cl.familyId)!).push(cl.personId);
  }
  const partnerFamilies = new Map<string, string[]>(); // person → families they are a partner in
  for (const f of data.families) {
    for (const pid of [f.partner1Id, f.partner2Id]) {
      if (!pid) continue;
      (partnerFamilies.get(pid) ?? partnerFamilies.set(pid, []).get(pid)!).push(f.id);
    }
  }

  out.set(homeId, 0);
  const queue = [homeId];
  const visit = (id: string | null | undefined, gen: number) => {
    if (!id || out.has(id)) return;
    out.set(id, gen);
    queue.push(id);
  };

  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    const gen = out.get(id)!;
    for (const famId of childFamilies.get(id) ?? []) {
      const f = familiesById.get(famId);
      visit(f?.partner1Id, gen - 1);
      visit(f?.partner2Id, gen - 1);
    }
    for (const famId of partnerFamilies.get(id) ?? []) {
      const f = familiesById.get(famId);
      visit(f?.partner1Id, gen);
      visit(f?.partner2Id, gen);
      for (const c of childrenOf.get(famId) ?? []) visit(c, gen + 1);
    }
  }
  return out;
}
