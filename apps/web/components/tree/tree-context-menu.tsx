'use client';

import { useResearchPreview } from '@/hooks/use-experimental-features';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import {
  Pencil,
  FlaskConical,
  UserPlus,
  Target,
  ArrowUpToLine,
  ArrowDownToLine,
  Table2,
  Hash,
  Link2,
  ExternalLink,
  Trash2,
  Eye,
  Maximize,
  RefreshCw,
  Map as MapIcon,
  Download,
  Highlighter,
  XCircle,
  Flag,
  Home,
  Layers,
  Check,
  Palette,
  CircleDashed,
  Plus,
  UserX,
} from 'lucide-react';
import { ReverseActionDialog } from '@/components/inbox/reverse-action-dialog';
import { normalizeSurname } from '@/lib/tree/surname-highlight';
import type { PersonListItem } from '@ancstra/shared';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { RoleGate } from '@/components/auth/role-gate';
import { formatShortcut } from '@/lib/tree/format-shortcut';
import type { RelationType } from '@/components/person-link-dialog';
import type { TreeGroupColor } from '@ancstra/db/vocab';
import { GROUP_COLORS, groupHue } from '@/components/tree/groups/group-colors';
import type { CardColors } from '@/components/tree/tree-utils';
import type { TreeGroup } from '@/components/tree/groups/use-tree-groups';

// ---------------------------------------------------------------------------
// Surface + trigger types
// ---------------------------------------------------------------------------

export type ContextMenuSurface =
  | { kind: 'node'; nodeId: string }
  | {
      kind: 'edge';
      edgeId: string;
      edgeFamilyId?: string;
      edgeChildId?: string;
      edgeType?: string;
      edgeValidationStatus?: string;
    }
  /** The "parents unknown" marker above a group of siblings. */
  | { kind: 'siblings'; familyId: string; siblingIds: string[]; someParentsKnown?: boolean }
  | { kind: 'pane' };

export interface ContextMenuTrigger {
  x: number;
  y: number;
  surface: ContextMenuSurface;
  /** Ids of all currently selected nodes. When length > 1 and surface is
   *  'node', the multi-select branch renders. */
  selectionIds: string[];
}

interface TreeContextMenuProps {
  trigger: ContextMenuTrigger | null;
  persons: PersonListItem[];
  onClose: () => void;
  onAddRelation: (
    kind: 'create' | 'link',
    relation: RelationType,
    target: { id: string; name: string; sex: 'M' | 'F' | 'U' },
    /** The family that gets the new parent, when it is known. */
    familyId?: string,
  ) => void;
  onDeleteRelationship: (edgeId: string) => void;
  /** Open the AlertDialog confirm for a single-person delete. The actual
   *  delete API call is owned by the parent. */
  onRequestDeletePerson: (personId: string) => void;
  /** Open the AlertDialog confirm for a bulk delete. */
  onRequestBulkDelete: (personIds: string[]) => void;
  onFocusOnPerson: (personId: string) => void;
  onSetTopologyAnchor: (
    person: PersonListItem,
    mode: 'ancestors' | 'descendants',
  ) => void;
  onFitView: () => void;
  onResetZoom: () => void;
  onToggleMinimap: () => void;
  /** Left out where a new person would not show up. */
  onAddPerson?: () => void;
  onExportSelection: (format: 'png' | 'svg' | 'pdf') => void;
  /** Currently active surname-branch highlight (lowercase). Used to label
   *  and disable/enable the "Highlight branch" / "Clear highlight" items. */
  activeHighlightSurname?: string | null;
  /** Set/clear the active surname highlight from the per-node menu. When
   *  omitted, the highlight items are not rendered. */
  onHighlightSurnameChange?: (surname: string | null) => void;
  /** Open the "research threads that touched this person" modal. When
   *  omitted, the menu item is not rendered. */
  onShowThreadsTouching?: (personId: string) => void;
  /** Start a new research thread seeded with the given person. When omitted,
   *  the menu item is not rendered. The handler is responsible for creating
   *  the thread, setting it active, and navigating to /research. */
  onStartResearchThread?: (personId: string, personName: string) => void;
  /** Current home person ("you are here"), for the set/clear home item. */
  homePersonId?: string | null;
  /** Set or clear the home person. When omitted, the item is not rendered. */
  onSetHomePerson?: (personId: string | null) => void;
  /** Mark people as unconfirmed, or confirm them. */
  onSetUnconfirmed: (personIds: string[], unconfirmed: boolean) => void;
  /** Ask why these unconfirmed people are not ours, and mark them so. */
  onRuleOut: (people: PersonListItem[]) => void;
  /** Tree groups: omitted for viewers, so the items are not rendered. */
  groupMenu?: {
    groups: TreeGroup[];
    onAdd: (group: TreeGroup, personIds: string[]) => void;
    onRemove: (group: TreeGroup, personIds: string[]) => void;
    onNew: (personIds: string[]) => void;
  };
  /** Card colours: omitted for viewers, and while no layout is open to save them to. */
  colorMenu?: {
    colors: CardColors;
    onSet: (personIds: string[], color: TreeGroupColor | null) => void;
  };
}

// ---------------------------------------------------------------------------
// Card colour (single person and selection)
// ---------------------------------------------------------------------------

function ColorItems({ personIds, colorMenu, onClose }: {
  personIds: string[];
  colorMenu: NonNullable<TreeContextMenuProps['colorMenu']>;
  onClose: () => void;
}) {
  const t = useTranslations('tree.contextMenu');
  const tColors = useTranslations('tree.groups.colours');
  const [first, ...others] = new Set(personIds.map((id) => colorMenu.colors[id] ?? 'none'));
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Palette />
        <span>{t('cardColor')}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-40">
        <DropdownMenuRadioGroup
          value={others.length === 0 ? first : ''}
          onValueChange={(v) => {
            colorMenu.onSet(personIds, v === 'none' ? null : (v as TreeGroupColor));
            onClose();
          }}
        >
          <DropdownMenuRadioItem value="none">
            <span aria-hidden className="size-3 shrink-0 rounded-full border border-muted-foreground" />
            {t('noCardColor')}
          </DropdownMenuRadioItem>
          {GROUP_COLORS.map((c) => (
            <DropdownMenuRadioItem key={c} value={c}>
              <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ backgroundColor: groupHue(c) }} />
              {tColors(c)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

// ---------------------------------------------------------------------------
// Tree groups items (single person and selection)
// ---------------------------------------------------------------------------

function GroupItems({
  personIds,
  groupMenu,
  onClose,
  selection,
}: {
  personIds: string[];
  groupMenu: NonNullable<TreeContextMenuProps['groupMenu']>;
  onClose: () => void;
  selection: boolean;
}) {
  const t = useTranslations('tree.groups.contextMenu');
  const { groups } = groupMenu;
  const memberOf = selection ? [] : groups.filter((g) => g.memberIds.includes(personIds[0]));
  const dot = (g: TreeGroup) => (
    <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: groupHue(g.color) }} />
  );
  return (
    <RoleGate permission="person:edit">
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Layers />
          <span>{selection ? t('groupSelected') : t('addToGroup')}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="min-w-48">
          {groups.map((g) => {
            const already = !selection && g.memberIds.includes(personIds[0]);
            return (
              <DropdownMenuItem
                key={g.id}
                disabled={already}
                onSelect={() => {
                  groupMenu.onAdd(g, personIds);
                  onClose();
                }}
              >
                {dot(g)}
                <span className="min-w-0 flex-1 truncate">{g.name}</span>
                {already && <Check className="ml-auto" />}
              </DropdownMenuItem>
            );
          })}
          {groups.length > 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem
            onSelect={() => {
              groupMenu.onNew(personIds);
              onClose();
            }}
          >
            <Plus />
            <span>{selection ? t('newGroupWithSelected', { count: personIds.length }) : t('newGroupWithThis')}</span>
          </DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {memberOf.length > 0 && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <XCircle />
            <span>{t('removeFromGroup')}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-48">
            {memberOf.map((g) => (
              <DropdownMenuItem
                key={g.id}
                onSelect={() => {
                  groupMenu.onRemove(g, personIds);
                  onClose();
                }}
              >
                {dot(g)}
                <span className="min-w-0 flex-1 truncate">{g.name}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
    </RoleGate>
  );
}

// ---------------------------------------------------------------------------
// Confirm / mark as unconfirmed (single person and selection)
// ---------------------------------------------------------------------------

function UnconfirmedItems({
  people,
  onSetUnconfirmed,
  onRuleOut,
  onClose,
}: {
  people: PersonListItem[];
  onSetUnconfirmed: TreeContextMenuProps['onSetUnconfirmed'];
  onRuleOut: TreeContextMenuProps['onRuleOut'];
  onClose: () => void;
}) {
  const t = useTranslations('tree.unconfirmed.menu');
  const unconfirmed = people.filter((p) => p.unconfirmed);
  // A mixed selection offers both, each for the people it would change.
  const item = (mark: boolean) => {
    const ids = people.filter((p) => Boolean(p.unconfirmed) !== mark).map((p) => p.id);
    if (ids.length === 0) return null;
    const Icon = mark ? CircleDashed : Check;
    return (
      <DropdownMenuItem
        onSelect={() => {
          onSetUnconfirmed(ids, mark);
          onClose();
        }}
      >
        <Icon />
        <span>{t(mark ? 'mark' : 'confirm', { count: ids.length })}</span>
      </DropdownMenuItem>
    );
  };
  return (
    <RoleGate permission="person:edit">
      {item(false)}
      {unconfirmed.length > 0 && (
        <DropdownMenuItem
          onSelect={() => {
            onRuleOut(unconfirmed);
            onClose();
          }}
        >
          <UserX />
          <span>{t('ruleOut', { count: unconfirmed.length })}</span>
        </DropdownMenuItem>
      )}
      {item(true)}
    </RoleGate>
  );
}

// ---------------------------------------------------------------------------
// Root: controlled DropdownMenu anchored at (x, y)
// ---------------------------------------------------------------------------

export function TreeContextMenu(props: TreeContextMenuProps) {
  const { trigger, onClose, ...rest } = props;
  const open = trigger !== null;

  // Virtual trigger element sits at the cursor position. Radix DropdownMenu
  // anchors `Content` to its `Trigger` element — there is no separate Anchor
  // primitive on DropdownMenu (unlike Popover). `pointerEvents: 'none'` and
  // `tabIndex={-1}` keep it out of the way of the canvas; Radix uses only
  // its bounding box for positioning.
  const triggerStyle: React.CSSProperties = React.useMemo(
    () => ({
      position: 'fixed',
      left: trigger?.x ?? 0,
      top: trigger?.y ?? 0,
      width: 1,
      height: 1,
      pointerEvents: 'none',
    }),
    [trigger?.x, trigger?.y],
  );

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      modal={false}
    >
      <DropdownMenuTrigger asChild>
        <span aria-hidden style={triggerStyle} tabIndex={-1} />
      </DropdownMenuTrigger>
      {trigger && <Body trigger={trigger} onClose={onClose} {...rest} />}
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------------------
// Body: switches per surface
// ---------------------------------------------------------------------------

function Body(
  props: Omit<TreeContextMenuProps, 'trigger'> & { trigger: ContextMenuTrigger },
) {
  const { trigger } = props;
  const isMultiNode =
    trigger.surface.kind === 'node' && trigger.selectionIds.length > 1;

  return (
    <DropdownMenuContent
      align="start"
      sideOffset={2}
      collisionPadding={8}
      className="min-w-56 pointer-coarse:min-w-64"
      onCloseAutoFocus={(e) => e.preventDefault()}
    >
      {isMultiNode ? (
        <MultiSelectItems {...props} />
      ) : trigger.surface.kind === 'node' ? (
        <NodeItems {...props} surface={trigger.surface} />
      ) : trigger.surface.kind === 'edge' ? (
        <EdgeItems {...props} surface={trigger.surface} />
      ) : trigger.surface.kind === 'siblings' ? (
        <SiblingsItems {...props} surface={trigger.surface} />
      ) : (
        <PaneItems {...props} />
      )}
    </DropdownMenuContent>
  );
}

// ---------------------------------------------------------------------------
// "Parents unknown" marker menu
// ---------------------------------------------------------------------------

function SiblingsItems({
  surface,
  persons,
  onClose,
  onAddRelation,
}: TreeContextMenuProps & {
  surface: Extract<ContextMenuSurface, { kind: 'siblings' }>;
}) {
  const t = useTranslations('tree.unknownParents');
  const tMenu = useTranslations('tree.contextMenu');
  const siblings = surface.siblingIds
    .map((id) => persons.find((p) => p.id === id))
    .filter((p) => p !== undefined);
  // The dialog lists the rest of the group. Those without parents come first.
  const [first] = siblings;
  if (!first) return null;

  return (
    <>
      <DropdownMenuLabel className="flex max-w-72 flex-col gap-0.5 px-2 py-1.5">
        <span className="text-sm font-medium text-foreground">{t(surface.someParentsKnown ? 'siblings' : 'label')}</span>
        <span className="truncate text-[11px] text-muted-foreground">
          {siblings.map((p) => p.givenName).join(', ')}
        </span>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      {(['father', 'mother'] as const).map((relation) => {
        const add = (kind: 'create' | 'link') => {
          onAddRelation(
            kind,
            relation,
            { id: first.id, name: `${first.givenName} ${first.surname}`.trim(), sex: first.sex },
            surface.familyId,
          );
          onClose();
        };
        const label = tMenu(`relations.${relation}`);
        return (
          <DropdownMenuGroup key={relation} aria-label={label}>
            <DropdownMenuLabel>{label}</DropdownMenuLabel>
            <RoleGate permission="family:create">
              <DropdownMenuItem onSelect={() => add('link')}>{tMenu('linkExisting')}</DropdownMenuItem>
            </RoleGate>
            <RoleGate permission="person:create">
              <DropdownMenuItem onSelect={() => add('create')}>{tMenu('newPerson')}</DropdownMenuItem>
            </RoleGate>
          </DropdownMenuGroup>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------------------
// Single-node menu
// ---------------------------------------------------------------------------

const ADD_RELATION_KEYS: RelationType[] = ['spouse', 'father', 'mother', 'child', 'sibling'];

function NodeItems({
  surface,
  persons,
  onClose,
  onAddRelation,
  onRequestDeletePerson,
  onFocusOnPerson,
  onSetTopologyAnchor,
  activeHighlightSurname,
  onHighlightSurnameChange,
  onShowThreadsTouching,
  onStartResearchThread,
  homePersonId,
  onSetHomePerson,
  onSetUnconfirmed,
  onRuleOut,
  groupMenu,
  colorMenu,
}: TreeContextMenuProps & { surface: { kind: 'node'; nodeId: string } }) {
  const router = useRouter();
  const t = useTranslations('tree.contextMenu');
  const researchOn = useResearchPreview();
  const tRelations = useTranslations('tree.contextMenu.relations');
  const tToasts = useTranslations('tree.contextMenu.toasts');
  const person = persons.find((p) => p.id === surface.nodeId);
  if (!person) return null;

  const fullName = `${person.givenName} ${person.surname}`.trim();
  const lifespan = formatLifespan(person);
  const target = { id: person.id, name: fullName, sex: person.sex };
  const normalizedNodeSurname = normalizeSurname(person.surname);
  const isAlreadyActive =
    !!activeHighlightSurname &&
    activeHighlightSurname === normalizedNodeSurname;

  const requestAddRelation = (
    kind: 'create' | 'link',
    relation: RelationType,
  ) => {
    onAddRelation(kind, relation, target);
    onClose();
  };

  return (
    <>
      <DropdownMenuLabel className="flex flex-col gap-0.5 px-2 py-1.5">
        <span className="text-sm font-medium text-foreground truncate">
          {fullName || t('unnamed')}
        </span>
        {lifespan && (
          <span className="text-[11px] text-muted-foreground">{lifespan}</span>
        )}
      </DropdownMenuLabel>

      <DropdownMenuSeparator />

      {/* Navigate group */}
      <DropdownMenuItem onSelect={onClose}>
        <Eye />
        <span>{t('viewDetails')}</span>
      </DropdownMenuItem>
      <RoleGate permission="person:edit">
        <DropdownMenuItem
          onSelect={() => {
            router.push(`/persons/${person.id}?view=record`);
            onClose();
          }}
        >
          <Pencil />
          <span>{t('editPerson')}</span>
          <DropdownMenuShortcut>{formatShortcut('E')}</DropdownMenuShortcut>
        </DropdownMenuItem>
      </RoleGate>
      {researchOn && (
        <DropdownMenuItem
          onSelect={() => {
            router.push(`/persons/${person.id}?view=board`);
            onClose();
          }}
        >
          <FlaskConical />
          <span>{t('research')}</span>
        </DropdownMenuItem>
      )}

      <DropdownMenuSeparator />

      {/* Add relation submenu */}
      <RoleGate permission="family:create">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <UserPlus />
            <span>{t('addRelation')}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-44">
            {ADD_RELATION_KEYS.map((relation) => (
              <DropdownMenuSub key={relation}>
                <DropdownMenuSubTrigger>
                  <span>{tRelations(relation)}</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="min-w-40">
                  <RoleGate permission="family:create">
                    <DropdownMenuItem
                      onSelect={() => requestAddRelation('link', relation)}
                    >
                      <span>{t('linkExisting')}</span>
                    </DropdownMenuItem>
                  </RoleGate>
                  <RoleGate permission="person:create">
                    <DropdownMenuItem
                      onSelect={() => requestAddRelation('create', relation)}
                    >
                      <span>{t('newPerson')}</span>
                    </DropdownMenuItem>
                  </RoleGate>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </RoleGate>

      <DropdownMenuSeparator />

      {/* Focus / filter */}
      <DropdownMenuItem
        onSelect={() => {
          onFocusOnPerson(person.id);
          onClose();
        }}
      >
        <Target />
        <span>{t('focusOnPerson')}</span>
      </DropdownMenuItem>
      {onSetHomePerson && (
        <DropdownMenuItem
          onSelect={() => {
            onSetHomePerson(homePersonId === person.id ? null : person.id);
            onClose();
          }}
        >
          <Home />
          <span>{homePersonId === person.id ? t('clearHomePerson') : t('setHomePerson')}</span>
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        onSelect={() => {
          onSetTopologyAnchor(person, 'ancestors');
          onClose();
        }}
      >
        <ArrowUpToLine />
        <span>{t('showAncestorsOnly')}</span>
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => {
          onSetTopologyAnchor(person, 'descendants');
          onClose();
        }}
      >
        <ArrowDownToLine />
        <span>{t('showDescendantsOnly')}</span>
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => {
          router.push(`/tree?view=table&topologyAnchor=${person.id}`);
          onClose();
        }}
      >
        <Table2 />
        <span>{t('seeInTableView')}</span>
      </DropdownMenuItem>

      {onHighlightSurnameChange ? (
        <>
          {normalizedNodeSurname ? (
            <DropdownMenuItem
              disabled={isAlreadyActive}
              onSelect={() => {
                onHighlightSurnameChange(normalizedNodeSurname);
                onClose();
              }}
            >
              <Highlighter />
              <span>
                {t('highlightSurnameBranch', { surname: person.surname })}
              </span>
            </DropdownMenuItem>
          ) : null}
          {activeHighlightSurname ? (
            <DropdownMenuItem
              onSelect={() => {
                onHighlightSurnameChange(null);
                onClose();
              }}
            >
              <XCircle />
              <span>{t('clearSurnameHighlight')}</span>
            </DropdownMenuItem>
          ) : null}
        </>
      ) : null}

      {groupMenu && <GroupItems personIds={[person.id]} groupMenu={groupMenu} onClose={onClose} selection={false} />}
      {colorMenu && <ColorItems personIds={[person.id]} colorMenu={colorMenu} onClose={onClose} />}
      <UnconfirmedItems people={[person]} onSetUnconfirmed={onSetUnconfirmed} onRuleOut={onRuleOut} onClose={onClose} />

      <DropdownMenuSeparator />

      {/* Sharing / utility */}
      <DropdownMenuItem
        onSelect={async () => {
          try {
            await navigator.clipboard.writeText(person.id);
            toast.success(tToasts('personIdCopied'));
          } catch {
            toast.error(tToasts('copyFailed'));
          }
          onClose();
        }}
      >
        <Hash />
        <span>{t('copyPersonId')}</span>
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={async () => {
          try {
            const link = `${window.location.origin}/persons/${person.id}`;
            await navigator.clipboard.writeText(link);
            toast.success(tToasts('shareLinkCopied'));
          } catch {
            toast.error(tToasts('copyFailed'));
          }
          onClose();
        }}
      >
        <Link2 />
        <span>{t('copyShareLink')}</span>
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => {
          window.open(`/persons/${person.id}`, '_blank', 'noopener,noreferrer');
          onClose();
        }}
      >
        <ExternalLink />
        <span>{t('openInNewTab')}</span>
      </DropdownMenuItem>

      {onShowThreadsTouching || onStartResearchThread ? (
        <>
          <DropdownMenuSeparator />
          {onStartResearchThread ? (
            <DropdownMenuItem
              onSelect={() => {
                const name =
                  `${person.givenName ?? ''} ${person.surname ?? ''}`.trim() ||
                  t('unnamed');
                onStartResearchThread(person.id, name);
                onClose();
              }}
            >
              <FlaskConical />
              <span>{t('startResearchThread')}</span>
            </DropdownMenuItem>
          ) : null}
          {onShowThreadsTouching ? (
            <DropdownMenuItem
              onSelect={() => {
                onShowThreadsTouching(person.id);
                // Don't onClose() — modal supersedes the menu and racing the
                // open with onClose() can suppress the dialog mount.
              }}
            >
              <FlaskConical />
              <span>{t('showThreadsTouching')}</span>
            </DropdownMenuItem>
          ) : null}
        </>
      ) : null}

      <DropdownMenuSeparator />

      {/* Destructive */}
      <RoleGate permission="person:delete">
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => {
            onRequestDeletePerson(person.id);
            // Don't onClose() — the AlertDialog mount supersedes the menu;
            // closing here would race the dialog open.
          }}
        >
          <Trash2 />
          <span>{t('deletePerson')}</span>
        </DropdownMenuItem>
      </RoleGate>
    </>
  );
}

// ---------------------------------------------------------------------------
// Multi-select menu (n >= 2)
// ---------------------------------------------------------------------------

function MultiSelectItems({
  trigger,
  onClose,
  onRequestBulkDelete,
  onExportSelection,
  onSetUnconfirmed,
  onRuleOut,
  groupMenu,
  colorMenu,
  persons,
}: TreeContextMenuProps & { trigger: ContextMenuTrigger }) {
  const t = useTranslations('tree.contextMenu');
  const ids = trigger.selectionIds;
  const people = persons.filter((p) => ids.includes(p.id));
  const personIds = people.map((p) => p.id);
  return (
    <>
      <DropdownMenuLabel className="px-2 py-1.5">
        <span className="text-sm font-medium text-foreground">
          {t('selectedCount', { count: ids.length })}
        </span>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      {groupMenu && personIds.length > 0 && (
        <GroupItems personIds={personIds} groupMenu={groupMenu} onClose={onClose} selection />
      )}
      {colorMenu && personIds.length > 0 && <ColorItems personIds={personIds} colorMenu={colorMenu} onClose={onClose} />}
      <UnconfirmedItems people={people} onSetUnconfirmed={onSetUnconfirmed} onRuleOut={onRuleOut} onClose={onClose} />
      <RoleGate permission="tree:export">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Download />
            <span>{t('bulkExport')}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-32">
            {(['png', 'svg', 'pdf'] as const).map((fmt) => (
              <RoleGate key={fmt} permission="tree:export">
                <DropdownMenuItem
                  onSelect={() => {
                    onExportSelection(fmt);
                    onClose();
                  }}
                >
                  <span>{fmt.toUpperCase()}</span>
                </DropdownMenuItem>
              </RoleGate>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </RoleGate>
      <DropdownMenuSeparator />
      <RoleGate permission="person:delete">
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => onRequestBulkDelete(ids)}
        >
          <Trash2 />
          <span>{t('deletePeopleCount', { count: ids.length })}</span>
        </DropdownMenuItem>
      </RoleGate>
    </>
  );
}

// ---------------------------------------------------------------------------
// Edge menu
// ---------------------------------------------------------------------------

function EdgeItems({
  surface,
  onClose,
  onDeleteRelationship,
}: TreeContextMenuProps & {
  surface: {
    kind: 'edge';
    edgeId: string;
    edgeFamilyId?: string;
    edgeChildId?: string;
    edgeType?: string;
    edgeValidationStatus?: string;
  };
}) {
  const t = useTranslations('tree.contextMenu');
  const [disputeOpen, setDisputeOpen] = React.useState(false);

  // Dispute targets the family for partner edges, the child for parent-child edges.
  const disputeKind: 'family' | 'child' | null =
    surface.edgeType === 'parentChild' && surface.edgeChildId
      ? 'child'
      : surface.edgeFamilyId
        ? 'family'
        : null;
  const canDispute =
    disputeKind !== null && surface.edgeValidationStatus === 'confirmed';

  const handleDispute = async (reason: string) => {
    const url =
      disputeKind === 'child'
        ? `/api/children/${surface.edgeChildId}/dispute`
        : `/api/families/${surface.edgeFamilyId}/dispute`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({} as { error?: string; message?: string }));
      throw new Error(body.message || body.error || 'Dispute failed');
    }
    toast.success('Relationship disputed');
    onClose();
    // Refresh tree to reflect new validation_status.
    if (typeof window !== 'undefined') window.location.reload();
  };

  // Note: the previously-considered "Edit relationship details" item
  // (router.push(`/families/${familyId}`)) was dropped — only an API
  // route exists at /api/families/[id]; there's no UI page, so the
  // navigation would 404. Re-add this when a families/[id] page lands.
  return (
    <>
      {canDispute && (
        <RoleGate permission="family:edit">
          <DropdownMenuItem
            onSelect={(e) => {
              e.preventDefault();
              setDisputeOpen(true);
            }}
          >
            <Flag />
            <span>Dispute relationship</span>
          </DropdownMenuItem>
        </RoleGate>
      )}
      <RoleGate permission="family:delete">
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => {
            onDeleteRelationship(surface.edgeId);
            onClose();
          }}
        >
          <Trash2 />
          <span>{t('deleteRelationship')}</span>
        </DropdownMenuItem>
      </RoleGate>
      <ReverseActionDialog
        open={disputeOpen}
        onOpenChange={setDisputeOpen}
        title={disputeKind === 'child' ? 'Dispute child-parent link' : 'Dispute relationship'}
        description="Flag this relationship as disputed. The edge stays in the tree but is marked for review."
        actionLabel="Dispute"
        onConfirm={handleDispute}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Pane (empty canvas) menu
// ---------------------------------------------------------------------------

function PaneItems({
  onClose,
  onFitView,
  onResetZoom,
  onToggleMinimap,
  onAddPerson,
}: TreeContextMenuProps) {
  const t = useTranslations('tree.contextMenu');
  return (
    <>
      {onAddPerson && (
        <RoleGate permission="person:create">
          <DropdownMenuItem
            onSelect={() => {
              onAddPerson();
              onClose();
            }}
          >
            <UserPlus />
            <span>{t('addPerson')}</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </RoleGate>
      )}
      <DropdownMenuItem
        onSelect={() => {
          onFitView();
          onClose();
        }}
      >
        <Maximize />
        <span>{t('fitView')}</span>
        <DropdownMenuShortcut>{formatShortcut('F')}</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => {
          onResetZoom();
          onClose();
        }}
      >
        <RefreshCw />
        <span>{t('resetZoom')}</span>
        <DropdownMenuShortcut>{formatShortcut('0')}</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() => {
          onToggleMinimap();
          onClose();
        }}
      >
        <MapIcon />
        <span>{t('toggleMinimap')}</span>
        <DropdownMenuShortcut>{formatShortcut('Mod M')}</DropdownMenuShortcut>
      </DropdownMenuItem>
    </>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatLifespan(p: PersonListItem): string | null {
  // PersonListItem has birth/death year fields shaped per @ancstra/shared.
  // Be permissive — different builds may expose these as `birthYear`,
  // `birth_year`, or nested under `vitals`. Probe defensively.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const any = p as any;
  const birth =
    any.birthYear ?? any.birth_year ?? any.vitals?.birthYear ?? null;
  const death =
    any.deathYear ?? any.death_year ?? any.vitals?.deathYear ?? null;
  if (!birth && !death) return null;
  return `${birth ?? '?'} – ${death ?? (p.isLiving ? '' : '?')}`.trim();
}

