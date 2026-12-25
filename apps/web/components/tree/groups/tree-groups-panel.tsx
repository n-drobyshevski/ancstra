'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, Eye, EyeOff, Layers, Loader2, MapPin, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { groupHue } from './group-colors';
import type { GroupsUi } from './use-groups-ui';
import type { TreeGroup, TreeGroupsApi } from './use-tree-groups';

interface Props {
  api: TreeGroupsApi;
  ui: GroupsUi;
  showFrames: boolean;
  onShowFramesChange: (v: boolean) => void;
  /** Pan the camera to a group's people. */
  onZoomToGroup: (g: TreeGroup) => void;
  /** Only ids that are on the canvas count towards the numbers shown. */
  visiblePersonIds: ReadonlySet<string>;
}

/** The list inside the toolbar popover and the phone sheet. */
export function TreeGroupsPanel({ api, ui, showFrames, onShowFramesChange, onZoomToGroup, visiblePersonIds }: Props) {
  const t = useTranslations('tree.groups');
  const { groups, isLoading, isError, canEdit } = api;
  const focusedRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    focusedRef.current?.scrollIntoView({ block: 'nearest' });
  }, [ui.focusedId, groups.length]);
  const switchId = 'tree-groups-show-frames';

  return (
    <div className="flex max-h-[min(32rem,70dvh)] flex-col">
      <div className="flex items-center justify-between gap-3 border-b px-3 py-2.5">
        <label htmlFor={switchId} className="flex items-center gap-2 text-sm font-medium">
          <Layers className="size-4 text-muted-foreground" aria-hidden />
          {t('showFrames')}
        </label>
        <Switch id={switchId} checked={showFrames} onCheckedChange={onShowFramesChange} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <div className="flex flex-col gap-2 p-3" role="status" aria-label={t('loading')}>
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : isError ? (
          <div className="flex flex-col items-start gap-2 p-3 text-sm" role="alert">
            <p className="flex items-center gap-1.5 text-destructive"><AlertTriangle className="size-4" aria-hidden />{t('loadError')}</p>
            <Button size="sm" variant="secondary" onClick={api.retry}>{t('retry')}</Button>
          </div>
        ) : groups.length === 0 ? (
          <div className="flex flex-col items-start gap-3 p-4">
            <p className="text-sm text-muted-foreground">{canEdit ? t('empty') : t('emptyViewer')}</p>
            {canEdit && (
              <Button size="sm" onClick={() => ui.openNew()}>
                <Plus className="size-3.5" aria-hidden />{t('newGroup')}
              </Button>
            )}
          </div>
        ) : (
          <ul className="flex flex-col py-1">
            {groups.map((g) => {
              const count = g.memberIds.filter((id) => visiblePersonIds.has(id)).length;
              const focused = ui.focusedId === g.id;
              return (
                <li
                  key={g.id}
                  ref={focused ? focusedRef : undefined}
                  data-group-row={g.id}
                  className={cn('flex items-center gap-1 px-2 py-1', focused && 'bg-accent/60', !g.visible && 'opacity-60')}
                >
                  <button
                    type="button"
                    onClick={() => onZoomToGroup(g)}
                    disabled={count === 0}
                    title={t('zoomTo', { name: g.name })}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:hover:bg-transparent"
                  >
                    <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ backgroundColor: groupHue(g.color) }} />
                    <span className="flex min-w-0 flex-col">
                      <span className="flex items-center gap-1 truncate text-sm font-medium">
                        {g.kind === 'place' && <MapPin className="size-3 shrink-0 text-muted-foreground" aria-hidden />}
                        <span className="truncate">{g.name}</span>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {g.memberIds.length === 0 ? t('membersNone') : t('members', { count })}
                        {g.kind === 'place' && g.placeQuery ? ` · ${g.placeQuery}` : ''}
                      </span>
                    </span>
                  </button>
                  {canEdit ? (
                    <>
                      <Button
                        variant="ghost" size="icon" className="size-7"
                        aria-label={g.visible ? t('hideOne', { name: g.name }) : t('showOne', { name: g.name })}
                        aria-pressed={g.visible}
                        onClick={() => void api.updateGroup(g.id, { visible: !g.visible }).catch(() => {})}
                      >
                        {g.visible ? <Eye className="size-4" aria-hidden /> : <EyeOff className="size-4" aria-hidden />}
                      </Button>
                      <Button variant="ghost" size="icon" className="size-7" aria-label={t('edit', { name: g.name })} onClick={() => ui.openEdit(g)}>
                        <Pencil className="size-3.5" aria-hidden />
                      </Button>
                      <Button variant="ghost" size="icon" className="size-7" aria-label={t('delete', { name: g.name })} onClick={() => ui.askDelete(g)}>
                        <Trash2 className="size-3.5" aria-hidden />
                      </Button>
                    </>
                  ) : (
                    <span className="px-1.5 text-muted-foreground" aria-hidden>
                      {g.visible ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {canEdit && groups.length > 0 && (
        <div className="border-t p-2">
          <Button size="sm" variant="secondary" className="w-full" onClick={() => ui.openNew()} disabled={api.saving}>
            {api.saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
            {t('newGroup')}
          </Button>
        </div>
      )}
    </div>
  );
}
