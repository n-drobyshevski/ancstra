'use client';

import { useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { trpc } from '@/lib/trpc/client';
import { useHasPermission } from '@/lib/auth/use-has-permission';
import { useLiveChanges } from '../live-updates';
import { useUnconfirmedActions } from '../use-unconfirmed-actions';
import type { TreeGroupColor, TreeGroupKind } from '@ancstra/db';

export interface TreeGroup {
  id: string;
  name: string;
  color: TreeGroupColor;
  kind: TreeGroupKind;
  placeQuery: string | null;
  visible: boolean;
  sortOrder: number;
  memberIds: string[];
}

export interface NewGroupInput {
  name: string;
  color: TreeGroupColor;
  kind: TreeGroupKind;
  placeQuery?: string | null;
  personIds?: string[];
}

/**
 * Tree groups for the canvas: the list (viewers read, editors write) and the
 * mutations, each refetching the list when done. Joining a group called
 * "Unconfirmed" also marks people, which changes the tree: it says so and
 * offers to undo it.
 */
export function useTreeGroups() {
  const t = useTranslations('tree.groups');
  const utils = trpc.useUtils();
  const canEdit = useHasPermission('person:edit');
  const query = trpc.treeGroups.list.useQuery(undefined, { staleTime: 30_000 });
  const refresh = useCallback(() => utils.treeGroups.list.invalidate(), [utils]);
  // Groups made from a place follow the tree, so its changes count too.
  useLiveChanges((changes) => {
    if (changes.some((c) => c.kind === 'groups' || c.kind === 'tree')) void refresh();
  });
  const onError = useCallback((err: { message: string }) => toast.error(err.message || t('saveFailed')), [t]);

  const { tell } = useUnconfirmedActions();
  const saved = useCallback(({ marked }: { marked: string[] }) => {
    if (marked.length > 0) tell(marked, true);
    return refresh();
  }, [tell, refresh]);

  const create = trpc.treeGroups.create.useMutation({ onSuccess: saved, onError });
  const update = trpc.treeGroups.update.useMutation({ onSuccess: saved, onError });
  const remove = trpc.treeGroups.delete.useMutation({ onSuccess: refresh, onError });
  const addMembers = trpc.treeGroups.addMembers.useMutation({ onSuccess: saved, onError });
  const removeMembers = trpc.treeGroups.removeMembers.useMutation({ onSuccess: refresh, onError });

  const groups = useMemo<TreeGroup[]>(() => (query.data ?? []) as TreeGroup[], [query.data]);

  return {
    groups,
    isLoading: query.isLoading,
    isError: query.isError,
    retry: () => void query.refetch(),
    canEdit,
    createGroup: (input: NewGroupInput) => create.mutateAsync({ ...input, placeQuery: input.placeQuery ?? undefined }),
    updateGroup: (id: string, patch: Partial<Omit<TreeGroup, 'id' | 'memberIds'>>) => update.mutateAsync({ id, patch }),
    deleteGroup: (id: string) => remove.mutateAsync({ id }),
    addMembers: (groupId: string, personIds: string[]) => addMembers.mutateAsync({ groupId, personIds }),
    removeMembers: (groupId: string, personIds: string[]) => removeMembers.mutateAsync({ groupId, personIds }),
    saving: create.isPending || update.isPending || remove.isPending || addMembers.isPending || removeMembers.isPending,
  };
}
export type TreeGroupsApi = ReturnType<typeof useTreeGroups>;
