import { toast } from 'sonner';
import { ownWriteHeaders } from '@/lib/live/tab';

/**
 * Client calls for linking relatives, shared by every "add a relative" UI so
 * they all follow the same rules: a second parent fills the free slot of the
 * child's family (one couple instead of two single parents), and linking a
 * partner offers to make them the parent of children who have only one.
 */

export type LinkResult =
  | { ok: true }
  | { ok: false; tooManyParents: boolean; error?: string };

/** Children of `parentId` with no second parent, returned when a couple is linked. */
export interface LoneChildren {
  parentId: string;
  partnerId: string;
  childIds: string[];
}

async function failure(res: Response): Promise<LinkResult> {
  const body = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
  return { ok: false, tooManyParents: body?.code === 'too_many_parents', error: body?.error };
}

/** `siblings`: who else gets this parent, from the checklist in the dialogs. */
export async function linkParentChild(
  parentId: string,
  childId: string,
  siblings?: { siblingIds: string[]; familyId?: string },
): Promise<LinkResult> {
  const res = await fetch('/api/families/with-child', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
    body: JSON.stringify({ parentId, childId, ...siblings }),
  });
  return res.ok ? { ok: true } : failure(res);
}

export async function linkPartners(
  partner1Id: string,
  partner2Id: string,
): Promise<{ ok: true; familyId: string; loneChildren: LoneChildren[] } | { ok: false; status: number }> {
  const res = await fetch('/api/families', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
    body: JSON.stringify({ partner1Id, partner2Id }),
  });
  if (!res.ok) return { ok: false, status: res.status };
  const body = (await res.json()) as { id: string; loneChildren?: LoneChildren[] };
  return { ok: true, familyId: body.id, loneChildren: body.loneChildren ?? [] };
}

/** Link `group.partnerId` as parent of each child; returns how many linked. */
export async function linkLoneChildren(group: LoneChildren): Promise<number> {
  let linked = 0;
  for (const childId of group.childIds) {
    if ((await linkParentChild(group.partnerId, childId)).ok) linked += 1;
  }
  return linked;
}

export interface LoneChildrenCopy {
  /** Question: {count}, {parent}, {partner}. */
  question: (v: { count: number; parent: string; partner: string }) => string;
  action: string;
  done: (v: { count: number; partner: string }) => string;
  failed: string;
}

/**
 * After a couple is linked, ask once per partner whose children have no
 * second parent whether the other partner is their parent too. They may be
 * step-children, so nothing changes until the user says yes.
 */
export function offerLoneChildren(
  groups: LoneChildren[],
  nameOf: (id: string) => string,
  copy: LoneChildrenCopy,
  onLinked: (childIds: string[]) => void,
): void {
  for (const group of groups) {
    const partner = nameOf(group.partnerId);
    toast(copy.question({ count: group.childIds.length, parent: nameOf(group.parentId), partner }), {
      id: `lone-children-${group.parentId}-${group.partnerId}`,
      duration: 20000,
      action: {
        label: copy.action,
        onClick: () => {
          void linkLoneChildren(group).then((count) => {
            if (count > 0) {
              toast.success(copy.done({ count, partner }));
              onLinked(group.childIds);
            } else {
              toast.error(copy.failed);
            }
          });
        },
      },
    });
  }
}
