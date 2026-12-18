'use client';

import { useCallback, useState } from 'react';
import type { TreeGroup } from './use-tree-groups';

export interface GroupDialogState {
  open: boolean;
  editing: TreeGroup | null;
  initialPersonIds: string[];
}

/** Open/closed state shared by the toolbar entry, the phone sheet, the chips and the context menu. */
export function useGroupsUi() {
  const [panelOpen, setPanelOpen] = useState(false);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<GroupDialogState>({ open: false, editing: null, initialPersonIds: [] });
  const [deleteTarget, setDeleteTarget] = useState<TreeGroup | null>(null);

  /** Chip click: open the panel on this group. */
  const openGroup = useCallback((id: string) => {
    setFocusedId(id);
    setPanelOpen(true);
  }, []);
  const openNew = useCallback((initialPersonIds: string[] = []) => {
    setDialog({ open: true, editing: null, initialPersonIds });
  }, []);
  const openEdit = useCallback((g: TreeGroup) => setDialog({ open: true, editing: g, initialPersonIds: [] }), []);
  const setDialogOpen = useCallback((open: boolean) => setDialog((d) => ({ ...d, open })), []);

  return {
    panelOpen,
    setPanelOpen: (o: boolean) => {
      setPanelOpen(o);
      if (!o) setFocusedId(null);
    },
    focusedId,
    openGroup,
    dialog,
    openNew,
    openEdit,
    setDialogOpen,
    deleteTarget,
    askDelete: setDeleteTarget,
  };
}
export type GroupsUi = ReturnType<typeof useGroupsUi>;
