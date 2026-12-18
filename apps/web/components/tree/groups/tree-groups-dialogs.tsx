'use client';

import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { PersonListItem } from '@ancstra/shared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { TreeGroupDialog } from './tree-group-dialog';
import type { GroupsUi } from './use-groups-ui';
import type { TreeGroupsApi } from './use-tree-groups';

/** The create/edit dialog and the delete confirmation. */
export function TreeGroupsDialogs({ api, ui, persons }: { api: TreeGroupsApi; ui: GroupsUi; persons: readonly PersonListItem[] }) {
  const t = useTranslations('tree.groups');
  const target = ui.deleteTarget;
  return (
    <>
      <TreeGroupDialog
        open={ui.dialog.open}
        onOpenChange={ui.setDialogOpen}
        api={api}
        persons={persons}
        editing={ui.dialog.editing}
        initialPersonIds={ui.dialog.initialPersonIds}
      />
      <AlertDialog open={!!target} onOpenChange={(o) => !o && ui.askDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{target ? t('deleteBody', { name: target.name }) : ''}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                if (!target) return;
                try {
                  await api.deleteGroup(target.id);
                  toast.success(t('toasts.deleted'));
                } catch {
                  /* toasted by the mutation */
                }
                ui.askDelete(null);
              }}
            >
              {t('confirmDelete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
