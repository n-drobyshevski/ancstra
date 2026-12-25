import type { TreeData } from '@ancstra/shared';

/** Family links indexed by person, built once per tree. */
export interface FamilyIndex {
  familiesById: Map<string, TreeData['families'][number]>;
  /** person → families they are a child of */
  childFamilies: Map<string, string[]>;
  /** family → child ids */
  childrenOf: Map<string, string[]>;
  /** person → families they are a partner in */
  partnerFamilies: Map<string, string[]>;
  personIds: Set<string>;
}

export function buildFamilyIndex(data: TreeData): FamilyIndex {
  const familiesById = new Map(data.families.map((f) => [f.id, f]));
  const childFamilies = new Map<string, string[]>();
  const childrenOf = new Map<string, string[]>();
  for (const cl of data.childLinks) {
    (childFamilies.get(cl.personId) ?? childFamilies.set(cl.personId, []).get(cl.personId)!).push(cl.familyId);
    (childrenOf.get(cl.familyId) ?? childrenOf.set(cl.familyId, []).get(cl.familyId)!).push(cl.personId);
  }
  const partnerFamilies = new Map<string, string[]>();
  for (const f of data.families) {
    for (const pid of [f.partner1Id, f.partner2Id]) {
      if (!pid) continue;
      (partnerFamilies.get(pid) ?? partnerFamilies.set(pid, []).get(pid)!).push(f.id);
    }
  }
  return { familiesById, childFamilies, childrenOf, partnerFamilies, personIds: new Set(data.persons.map((p) => p.id)) };
}

/**
 * Generation of every person reachable from `homeId`, relative to the home
 * person: parents are -1, children +1, partners share a generation.
 * Computed from family links, not screen positions, so labels stay right
 * after cards are dragged. Breadth-first, so when a pedigree collapse gives
 * someone two possible generations the one nearest the home person wins.
 *
 * Pass a prebuilt `index` when calling this for many home people over the
 * same tree; building it is the expensive part.
 */
export function computeGenerations(
  data: TreeData,
  homeId: string,
  index: FamilyIndex = buildFamilyIndex(data),
): Map<string, number> {
  const out = new Map<string, number>();
  if (!index.personIds.has(homeId)) return out;
  const { familiesById, childFamilies, childrenOf, partnerFamilies } = index;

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
