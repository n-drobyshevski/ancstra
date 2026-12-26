'use client';

import { useResearchPreview } from '@/hooks/use-experimental-features';
import { useLongPressMenu } from '@/lib/tree/use-long-press-menu';
import { use, useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import {
  ReactFlow,
  MiniMap,
  MiniMapNode,
  Controls,
  ControlButton,
  Background,
  BackgroundVariant,
  useNodesState,
  useEdgesState,
  useReactFlow,
  type Node,
  type Edge,
  type OnNodesChange,
  type Connection,
  ReactFlowProvider,
  SelectionMode,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import type { PersonListItem, TreeData } from '@ancstra/shared';
import { cn } from '@/lib/utils';
import { PersonNode } from './person-node';
import { PartnerEdge } from './partner-edge';
import { ParentChildEdge } from './parent-child-edge';
import { BusLanesContext, useBusLanes } from '@/lib/tree/use-bus-lanes';
import { FanHubContext } from '@/lib/tree/fan-context';
import { bendIntoFan, type FanHub } from '@/lib/tree/fan-layout';
import { ProposedEdge } from './proposed-edge';
import { TreeToolbar } from './tree-toolbar';
import { computeGroupFrames } from './group-frames';
import { GroupChipNode, GroupFrameNode, frameNodes } from './groups/group-frame-node';
import { useTreeGroups } from './groups/use-tree-groups';
import { useGroupsUi } from './groups/use-groups-ui';
import { TreeGroupsEntry, TreeGroupsSheet } from './groups/tree-groups-entry';
import { TreeGroupsDialogs } from './groups/tree-groups-dialogs';
import { TreeJumpSearch } from './tree-jump-search';
import { Home as HomeIcon } from 'lucide-react';
import { NO_PORTRAITS, PortraitsContext } from '@/components/photos/person-portrait';
import { TreeFiltersPanel } from './tree-filters-panel';
import { TreeContextMenu, type ContextMenuTrigger } from './tree-context-menu';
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
import { DraftPersonNode } from './draft-person-node';
import { DraftFactsheetNode } from './draft-factsheet-node';
import { PersonCreateDialog } from '@/components/person-create-dialog';
import { PersonLinkDialog, type RelationType } from '@/components/person-link-dialog';
import { personDetailCache } from '@/lib/tree/person-detail-cache';
import { useActiveThread } from '@/lib/research/active-thread';
import { useTreeOverlay } from '@/lib/research/tree-overlay';
import { PersonThreadsModal } from '@/components/research/threads/person-threads-modal';
import {
  treeDataToFlow,
  mergeServerEdges,
  unknownParentsNodes,
  personNodeGeometry,
  applyDagreLayout,
  applyPositionMap,
  cardSpacing,
  extractPositions,
  relaxOverlapsByRank,
  rescaleSpacingByMode,
  validateConnection,
  parseLayoutData,
  serializeLayoutData,
  type CardColors,
  type NodeStyle,
  applyFilters,
  applyEdgeFilters,
  groupFrameOptions,
  arrangeUnlinked,
  isUnlinkedNode,
  placeBelow,
} from './tree-utils';
import { HeldCards } from '@/lib/live/held-cards';
import type { Point } from '@/lib/tree/tween-positions';
import { useLatest, useNodeTween, usePendingPositions } from './use-node-tween';
import { useLayoutSaver } from './use-layout-saver';
import { useLiveDrags } from './use-live-drags';
import { useLiveLayout, type LayoutUpdate } from './use-live-layout';
import { LiveMotion } from './live-motion';
import { useLiveChanges } from './live-updates';
import { ownWriteHeaders } from '@/lib/live/tab';
import type { LayoutChange } from '@/lib/tree/layout-save-queue';
import { useEffectiveRole } from '@/lib/auth/use-has-permission';
import { hasPermission } from '@ancstra/auth/permissions';
import { withSavedPositions } from '@/lib/tree/place-new-nodes';
import { useTreeTableFilters } from './use-tree-table-filters';
import { trpc } from '@/lib/trpc/client';
import { useRouter } from 'next/navigation';
import { offerLoneChildren, type LoneChildren } from '@/lib/persons/link-relatives';
import { useTranslations } from 'next-intl';
import { useHasPermission } from '@/lib/auth/use-has-permission';
import { UnknownParentsNode } from './unknown-parents-node';
import { SiblingEdge } from './sibling-edge';
import { ParentSiblingsDialog } from './parent-siblings-dialog';
import { familyAwaitingParent } from '@/lib/family/parent-slot';
import { toast } from 'sonner';
import { useQualityData } from '@/lib/tree/use-quality-data';
import { useConnectionLock } from '@/lib/graph/use-connection-lock';
import { classifyApiError } from '@/lib/api/classify-error';
import {
  readNodeStylePreference,
  writeNodeStylePreference,
} from '@/lib/tree/node-style-storage';
import { readShowDates, readShowLivingIndicator, readShowCitations } from '@/lib/tree/view-prefs-storage';
import type { DefaultTreeLayout } from '@/lib/cache/tree';
import type { LayoutMemory } from '@/lib/tree/layout-memory';
import { applyPhoneTreeLayout, type PhoneTreeLayout } from '@/lib/tree/phone-layout';
import type { ProposedRelationshipForCanvas } from '@/lib/queries';
import { useTreeViewPrefs } from '@/lib/tree/use-tree-view-prefs';
import { useTreeExport } from '@/lib/tree/use-tree-export';
import { computeColoringMap, SURNAME_TONE } from '@/lib/tree/coloring';
import type { TreeGroupColor } from '@ancstra/db/vocab';
import { cardTone } from './groups/group-colors';
import { computeSurnameHighlightSet } from '@/lib/tree/surname-highlight';
import type { SurnameHighlightStyle } from '@/lib/tree/view-prefs-storage';
import { useTreeNavigation } from '@/lib/tree/use-tree-navigation';
import { computeGenerations } from '@/lib/tree/generations';
import { TreeGenerationRail } from './tree-generation-rail';
import { TreeTrail } from './tree-trail';
import type { TreeChart } from './tree-view-switch';
import { UnconfirmedViewSwitch } from './unconfirmed-view-switch';
import type { UnconfirmedToggleProps } from './unconfirmed-toggle';
import { RuleOutDialog, ruleOutSubject, type RuleOutSubject } from './rule-out-dialog';
import { useUnconfirmedActions } from './use-unconfirmed-actions';

const nodeTypes = { person: PersonNode, unknownParents: UnknownParentsNode, draftPerson: DraftPersonNode, draftFactsheet: DraftFactsheetNode, groupFrame: GroupFrameNode, groupChip: GroupChipNode };
const edgeTypes = { partner: PartnerEdge, parentChild: ParentChildEdge, sibling: SiblingEdge, proposed: ProposedEdge };
const NO_EDGES: Edge[] = [];
/** Fit on phones: stop zooming out at a scale where card text is still legible. */
const MOBILE_FIT = { padding: 0.1, minZoom: 0.75 } as const;
/** The detail sheet's first snap point, as a share of the screen height (see mobile-detail-sheet). */
const MOBILE_SHEET_PEEK = 0.35;

/**
 * Tailwind class for the React Flow Controls margin, keyed off the active
 * Vaul snap of the mobile detail sheet. Returns an empty string when the
 * sheet is closed (no offset needed) or when running on desktop. The
 * literal class strings are kept inline so Tailwind's content scanner can
 * pre-generate them — don't switch to interpolation.
 */
function controlsOffsetClass(snap: number | string | null | undefined): string {
  if (snap === null || snap === undefined) return '';
  if (typeof snap !== 'number') return '!mb-[38dvh]';
  if (snap >= 0.7) return '!opacity-0 !pointer-events-none';
  if (snap >= 0.5) return '!mb-[63dvh]';
  return '!mb-[38dvh]';
}

interface TreeCanvasProps {
  treeData: TreeData;
  /** Server-preloaded default layout. When provided, the first render uses
   *  its saved positions instead of fresh dagre — eliminates the post-mount
   *  flash that would otherwise reorder all nodes ~300ms after mount. */
  defaultLayout?: DefaultTreeLayout | null;
  /** The layout as an earlier canvas on this page left it; newer than `defaultLayout`. */
  layoutMemory?: LayoutMemory;
  /** Phones only: positions computed on the server for this exact tree.
   *  Replaces the first auto-layout run, which costs a slow phone a few
   *  hundred ms on a large tree. Ignored when it doesn't fit the current nodes or options. */
  phoneLayout?: PhoneTreeLayout | null;
  /** Pending proposed relationships. Rendered as ghost edges only when
   *  `prefs.showProposals` is true. Empty array if none. */
  proposedRelationships?: ProposedRelationshipForCanvas[];
  focusPersonId?: string;
  focusKey?: number;
  paletteOpen: boolean;
  onTogglePalette: () => void;
  onSelectPerson: (person: PersonListItem | null) => void;
  view: 'canvas' | 'table';
  onSetView: (v: 'canvas' | 'table') => void;
  /** Desktop toolbar: switch between the tree and the ancestor fan. */
  onSetChart?: (c: TreeChart) => void;
  /** `unconfirmed-graph`: `shownIds` are the unconfirmed people without a link
   *  to the family. Everyone else is on the Tree tab, so what would act on
   *  them (search, home person, Auto Layout, new people) leaves them out. */
  chart?: TreeChart;
  /** A line of text over the canvas. */
  note?: string | null;
  /** Shows or hides unconfirmed people without a link to the family. */
  unconfirmed?: UnconfirmedToggleProps;
  isMobile?: boolean;
  /** Active Vaul snap of the mobile detail sheet, or undefined when the
   *  sheet is closed. Drives the React Flow Controls offset so the zoom +
   *  fit-view buttons stay clear of the sheet at the peek and reading snaps,
   *  and disappear at the deepest snap. Vaul snaps are typed as
   *  `number | string` (string forms like "200px" are also legal); we treat
   *  string snaps as the peek default. */
  detailSnap?: number | string | null;
  showGaps?: boolean;
  onShowGapsChange?: (v: boolean) => void;
  mobileToolbarSlot?: (props: {
    onAutoLayout: () => void;
    onExportPng: () => void;
    onExportSvg: () => void;
    onExportPdf: () => void;
    /** The person search, styled for the phone bar. */
    search: React.ReactNode;
    /** Open the tree-groups sheet. */
    onOpenGroups: () => void;
    unconfirmed?: UnconfirmedToggleProps;
  }) => React.ReactNode;
  /** Imperative focus callback — used by the context menu's "Switch to person" toast action. */
  onFocusPerson?: (personId: string) => void;
  /** Pin a person as the topology anchor and switch the URL filter to
   *  ancestors-only or descendants-only. Wired to the right-click menu's
   *  "Show ancestors only" / "Show descendants only" items. */
  onSetTopologyAnchor?: (
    person: PersonListItem,
    mode: 'ancestors' | 'descendants',
  ) => void;
  /** Who to show: the people of the active topology filter (anchor + mode),
   *  or everyone but the unconfirmed people without a link to the family.
   *  When `null` (or omitted), every person renders. When a Set is provided,
   *  person nodes whose id is not in the Set are hidden via xyflow's native
   *  `hidden` flag, along with any edge that touches a hidden endpoint.
   *  Drafts are unaffected. */
  shownIds?: ReadonlySet<string> | null;
  /** Currently active surname for the patrilineal-branch highlight feature
   *  (lowercase, normalized). `null` = feature off. Members of the active
   *  branch render with a spotlight tone (replace mode) or accent ring
   *  (overlay mode); non-members dim. */
  activeHighlightSurname?: string | null;
  /** Set/clear the active surname highlight. Wired to the toolbar popover
   *  AND to each PersonNode's right-click context menu. */
  onHighlightSurnameChange?: (surname: string | null) => void;
  /** How the surname highlight composes with the active Coloring mode. */
  highlightStyle?: SurnameHighlightStyle;
  onHighlightStyleChange?: (s: SurnameHighlightStyle) => void;
}

function TreeCanvasInner({ treeData, defaultLayout: loadedLayout = null, layoutMemory, phoneLayout, proposedRelationships, focusPersonId, focusKey, paletteOpen, onTogglePalette, onSelectPerson, view, onSetView, onSetChart, chart = 'tree', note, isMobile, detailSnap, showGaps: externalShowGaps, onShowGapsChange: _onShowGapsChange, mobileToolbarSlot, onFocusPerson, onSetTopologyAnchor, shownIds, activeHighlightSurname = null, onHighlightSurnameChange, highlightStyle = 'overlay', onHighlightStyleChange, unconfirmed }: TreeCanvasProps) {
  void _onShowGapsChange;
  const reactFlow = useReactFlow();
  const { fitView, screenToFlowPosition, getNode, getNodes } = reactFlow;
  const router = useRouter();
  const tRelatives = useTranslations('persons.relatives');
  const tPartnerDelete = useTranslations('tree.partnerDelete');
  const tMobile = useTranslations('tree.mobile');
  const canvasBoxRef = useRef<HTMLDivElement>(null);
  const researchOn = useResearchPreview();
  // Touch: press and hold a card or line for its menu (iOS sends no contextmenu).
  useLongPressMenu(canvasBoxRef, true);
  const connectionLock = useConnectionLock<'spouse' | 'parentChild'>({
    symmetricTypes: ['spouse'],
  });

  // Server-stored user preferences (tree layout behaviors). Read once and
  // cached by tRPC; defaults to "on" while the query is in-flight so the
  // first render applies the same ordering the user will see post-fetch.
  const { data: userPrefs } = trpc.userPreferences.get.useQuery(undefined, {
    staleTime: 60_000,
  });
  const genealogicalOrdering = userPrefs?.treeGenealogicalOrdering ?? true;
  const unlinkedOnly = chart === 'unconfirmed-graph';

  const { nodes: rawNodes, edges: rawEdges } = useMemo(
    () => treeDataToFlow(treeData, { genealogicalOrdering }),
    [treeData, genealogicalOrdering],
  );

  // The canvas opens with this layout and keeps its own state from then on.
  const [defaultLayout] = useState(() => (layoutMemory ? layoutMemory.latest(loadedLayout) : loadedLayout));

  // Card size on the first render. The layout decides, because its positions
  // are spaced for one size and everyone in the family opens the same one.
  // Layouts saved before the size was part of them fall back to what this
  // browser used last. Phones are always compact by design (touch targets /
  // horizontal density).
  const [initStyle] = useState<NodeStyle>(() => {
    if (isMobile) return 'compact';
    const saved = defaultLayout ? parseLayoutData(defaultLayout.layoutData).nodeStyle : undefined;
    return saved ?? readNodeStylePreference() ?? 'wide';
  });
  // First render: dagre auto-layout for sane defaults, then overlay any saved
  // positions on top. Persons present in the tree but not in the saved layout
  // (e.g. recently added) keep their dagre-computed positions instead of
  // collapsing to (0,0).
  const initialNodes = useMemo(() => {
    const initShowDates = readShowDates() ?? true;
    const initShowLivingIndicator = readShowLivingIndicator() ?? true;
    const initShowCitations = readShowCitations() ?? false;
    const precomputed =
      isMobile && phoneLayout && genealogicalOrdering && initStyle === 'compact'
        ? applyPhoneTreeLayout(rawNodes, phoneLayout)
        : null;
    const laid = (
      precomputed ??
      applyDagreLayout(rawNodes, rawEdges, undefined, initStyle, { genealogicalOrdering })
    ).map((n) =>
      n.type === 'person'
        ? {
            ...n,
            data: {
              ...n.data,
              nodeStyle: initStyle,
              showDates: initShowDates,
              showLivingIndicator: initShowLivingIndicator,
              showCitations: initShowCitations,
            },
          }
        : n,
    );
    // Saved layouts are arranged on desktop for wide cards. Phones draw
    // compact cards, so they use their own tight auto-layout instead of
    // inheriting desktop spacing (which left a card-width gap between cards).
    if (!defaultLayout || isMobile) return laid;
    // People the saved layout doesn't know yet go where auto layout would
    // put them beside their relatives, instead of on top of someone.
    const { positions } = parseLayoutData(defaultLayout.layoutData);
    return withSavedPositions(laid, positions, rawEdges, cardSpacing(initStyle));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isMobile is fixed per mount
  }, [rawNodes, rawEdges, initStyle, defaultLayout, genealogicalOrdering, phoneLayout]);

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(rawEdges);
  // Set while the canvas is arranged as a fan: the hub the lines bend
  // around. Saved with the layout. Phones always use their own row layout.
  const [fanHub, setFanHub] = useState<FanHub | null>(() =>
    !isMobile && defaultLayout ? (parseLayoutData(defaultLayout.layoutData).fan ?? null) : null,
  );
  const getFanHub = useLatest(fanHub);
  // Colours people gave to cards. Part of the layout, so everyone sees them, also on phones.
  const [cardColors, setCardColors] = useState<CardColors>(() =>
    (defaultLayout && parseLayoutData(defaultLayout.layoutData).colors) || {},
  );

  // Active research thread overlay: when a thread is set, persons it has
  // touched get a `threadOverlay: 'highlighted'`, others get `'dimmed'`.
  // Both states render in person-node.tsx via Tailwind classes.
  const { thread: activeThread } = useActiveThread();
  const { data: threadOverlayData } = useTreeOverlay(activeThread?.id ?? null);

  // Time-scrubber: 1.0 = "now" (all touched persons visible), 0.0 = before
  // the earliest event in the thread (no touched persons visible). Linearly
  // interpolated to a wall-clock timestamp from the thread's events.
  const [threadScrubberValue, setThreadScrubberValue] = useState(1);
  // Reset to 1.0 ("now") whenever the active thread changes — so switching
  // threads doesn't carry over a partial scrub from the previous thread.
  useEffect(() => { setThreadScrubberValue(1); }, [activeThread?.id]);

  const threadEffectiveTs = useMemo(() => {
    if (!threadOverlayData) return null;
    const ts = Array.from(threadOverlayData.firstSeenAt.values()).sort();
    if (ts.length === 0) return null;
    const first = ts[0];
    const last = ts[ts.length - 1];
    const firstMs = new Date(first).getTime();
    const lastMs = new Date(last).getTime();
    return new Date(firstMs + (lastMs - firstMs) * threadScrubberValue).toISOString();
  }, [threadOverlayData, threadScrubberValue]);

  // Right-click "Show threads that touched this person" modal state. The
  // canvas owns the state because the context menu unmounts on close —
  // keeping it here makes the modal survive the menu's lifecycle.
  const [personThreadsModalId, setPersonThreadsModalId] = useState<string | null>(null);

  const [contextMenu, setContextMenu] = useState<ContextMenuTrigger | null>(
    null,
  );

  // Delete confirmation — drives the AlertDialog mount(s). We support two
  // shapes: single-person (driven by the right-click menu's "Delete person"
  // item) and bulk (driven by the multi-select menu's "Delete N people").
  const [deleteDialog, setDeleteDialog] = useState<
    | { kind: 'single'; personId: string; personName: string }
    | { kind: 'bulk'; personIds: string[] }
    | null
  >(null);

  // Add-relation dialog state — hoisted to canvas so it survives the context
  // menu unmounting. Driven by the menu's onAddRelation callback (or in the
  // future, by the detail panel / mobile sheet too).
  const [relationDialog, setRelationDialog] = useState<{
    kind: 'create' | 'link';
    relation: RelationType;
    target: { id: string; name: string; sex: 'M' | 'F' | 'U' };
    familyId?: string;
  } | null>(null);
  // A parent was dragged onto someone with siblings: ask who else gets them.
  const [parentPrompt, setParentPrompt] = useState<{
    parent: PersonListItem;
    child: PersonListItem;
    familyId: string;
  } | null>(null);

  // Layout management state
  const [layouts, setLayouts] = useState<{ id: string; name: string; isDefault: boolean }[]>([]);
  const [activeLayoutId, setActiveLayoutId] = useState<string | null>(defaultLayout?.id ?? null);
  const [activeLayoutName, setActiveLayoutName] = useState<string | null>(defaultLayout?.name ?? null);
  // The layout is shared by the family, so a save names only what changed.
  // Phones never save: they lay the tree out on every load with compact
  // cards. Viewers may move cards, on their own screen only.
  // Until the session has loaded the role is unknown: try, so an early drag
  // isn't lost. The server decides either way.
  const role = useEffectiveRole();
  const canEditTree = role === null || hasPermission(role, 'person:edit');
  const canSaveLayout = !isMobile && canEditTree;
  const tLayout = useTranslations('tree.layout');
  const layoutSaver = useLayoutSaver({
    layoutId: activeLayoutId,
    enabled: canSaveLayout,
    onMovesFailed: () => toast.error(tLayout('movesFailed'), { id: 'tree-layout-moves' }),
  });
  const [heldByOthers] = useState(() => new HeldCards());
  const moveNodesTo = useNodeTween(getNodes, setNodes, heldByOthers.has);

  // URL-driven filter state (single source of truth; shared with table view).
  // The canvas's dim pipeline uses the URL filters directly via applyFilters().
  // Sex/living toggles live in the filters panel.
  const { filters } = useTreeTableFilters();
  const prefs = useTreeViewPrefs();
  const portraits = use(PortraitsContext);
  const { showMinimap } = prefs;
  // Tree groups: tinted frames behind people, computed from the layout below.
  const groupsApi = useTreeGroups();
  const groupsUi = useGroupsUi();
  const tGroups = useTranslations('tree.groups');
  // Canvas reads showGaps directly from prefs (localStorage). Parent's showGaps
  // prop is accepted (legacy) but ignored on canvas. Table view manages its own
  // showGaps via the parent state. v1 limitation: canvas/table toggles do not
  // sync across views.
  void externalShowGaps;
  const showGaps = prefs.showDataQuality;
  const [nodeStyle, setNodeStyle] = useState<NodeStyle>(initStyle);
  const effectiveNodeStyle = isMobile ? 'compact' : nodeStyle;
  const { qualityData } = useQualityData(showGaps, treeData.persons);

  // Others work on the same layout: their moves glide in as they are saved.
  const closeDeletedLayout = useCallback(() => {
    setActiveLayoutId(null);
    setActiveLayoutName(null);
    toast.info(tLayout('deletedElsewhere'), { id: 'tree-layout-deleted' });
  }, [tLayout]);
  const applyLayoutUpdate = useCallback((update: LayoutUpdate) => {
    if (update.fan !== undefined && JSON.stringify(update.fan) !== JSON.stringify(getFanHub())) setFanHub(update.fan);
    const style = update.nodeStyle;
    if (style && style !== nodeStyle) {
      setNodeStyle(style);
      setNodes((nds) => nds.map((n) => (n.type === 'person' ? { ...n, data: { ...n.data, nodeStyle: style } } : n)));
    }
    if (update.colors) setCardColors(update.colors);
    if (update.positions.size > 0) moveNodesTo(update.positions, () => {});
  }, [getFanHub, nodeStyle, setNodes, moveNodesTo]);
  const liveLayout = useLiveLayout({
    layoutId: activeLayoutId,
    initial: defaultLayout?.layoutData ?? null,
    enabled: !isMobile,
    saves: canSaveLayout,
    saver: layoutSaver,
    held: heldByOthers,
    getNodes,
    onUpdate: applyLayoutUpdate,
    onDeleted: closeDeletedLayout,
  });
  const showDragToOthers = useLiveDrags({
    held: heldByOthers,
    layoutId: isMobile ? null : activeLayoutId,
    saves: canSaveLayout,
    getNodes,
    getNode,
    setNodes,
    putBack: (positions) => applyLayoutUpdate({ positions }),
  });
  const [, startTransition] = useTransition();

  // What the next canvas on this page should open with. Phones place the
  // cards themselves, so from them only the colours count.
  const readLayout = useLatest((): DefaultTreeLayout | null => {
    if (!activeLayoutId) return null;
    const saved = defaultLayout ? parseLayoutData(defaultLayout.layoutData) : { positions: {} };
    const now = isMobile
      ? saved
      : { positions: extractPositions(nodes.filter((n) => n.type === 'person')), fan: fanHub, nodeStyle };
    return {
      id: activeLayoutId,
      name: activeLayoutName ?? '',
      layoutData: serializeLayoutData(now.positions, now.fan, now.nodeStyle, cardColors),
    };
  });
  useEffect(
    () => layoutMemory?.attach(loadedLayout, () => readLayout()()),
    [layoutMemory, loadedLayout, readLayout],
  );

  // Where dropped draft cards were, for the people they become.
  const { pin: pinPendingPosition, take: takePendingPositions } = usePendingPositions();

  // Sync nodes/edges when treeData changes (after router.refresh)
  const treeDataRef = useRef(treeData);
  useEffect(() => {
    if (treeDataRef.current === treeData) return;
    treeDataRef.current = treeData;

    // Everyone already on the canvas stays where they are. People new to
    // it (just added, or added elsewhere) go where auto layout would put
    // them next to their relatives, or where their draft card was dropped.
    const prev = getNodes();
    const before = new Map(prev.map((n) => [n.id, n] as const));
    const existing = liveLayout.settledPositions(prev);
    const pinned = takePendingPositions();
    const laid = withSavedPositions(
      applyDagreLayout(
        rawNodes,
        rawEdges,
        showGaps ? 82 : undefined,
        effectiveNodeStyle,
        { genealogicalOrdering },
      ),
      existing,
      rawEdges,
      cardSpacing(effectiveNodeStyle),
      pinned,
    );
    const next = [
      ...laid.map((n) => ({
        ...n,
        // Someone else's edit must not clear this user's selection.
        selected: before.get(n.id)?.selected,
        dragging: before.get(n.id)?.dragging,
        measured: before.get(n.id)?.measured,
        data: {
          ...n.data,
          nodeStyle: effectiveNodeStyle,
          showDates: prefs.showDates,
          showLivingIndicator: prefs.showLivingIndicator,
          showCitations: prefs.showCitations,
        },
      })),
      // Drafts still being filled in stay on the canvas.
      ...prev.filter((n) => n.type === 'draftPerson' || n.type === 'draftFactsheet'),
    ];
    // Keep the new people's places in the saved layout. A card this user
    // dropped somewhere stays there. The others only fill gaps: every open
    // canvas places them, and one of them may already have been moved.
    const added = extractPositions(laid.filter((n) => !existing.has(n.id)));
    const dropped = Object.fromEntries(Object.entries(added).filter(([id]) => pinned.has(id)));
    const placed = Object.fromEntries(Object.entries(added).filter(([id]) => !pinned.has(id)));
    layoutSaver.fill(liveLayout.placesToSave(placed));
    layoutSaver.move(dropped);

    startTransition(() => {
      setNodes(next);
      setEdges((prev) => mergeServerEdges(rawEdges, prev));
    });
  }, [treeData, rawNodes, rawEdges, getNodes, setNodes, setEdges, showGaps, effectiveNodeStyle, prefs.showDates, prefs.showLivingIndicator, prefs.showCitations, genealogicalOrdering, takePendingPositions, layoutSaver, liveLayout]);

  useEffect(() => liveLayout.arrived(nodes), [liveLayout, nodes]);

  // The tree has no saved layout at all (see the first-visit save below).
  const [hasNoLayout, setHasNoLayout] = useState(false);

  // Fetch the layouts LIST for the dropdown menu. The default layout's
  // positions are already applied via the server-preloaded `defaultLayout`
  // prop (see `initialNodes`) so there is no async re-positioning here.
  useEffect(() => {
    fetch('/api/layouts')
      .then((r) => r.json())
      .then((data) => {
        const list = data.layouts ?? [];
        setLayouts(list);
        if (defaultLayout) return;
        // No DB layout. Migrate any pre-API localStorage layout into the API.
        if (Array.isArray(data.layouts) && !list.some((l: { isDefault: boolean }) => l.isDefault) && !localStorage.getItem('ancstra-tree-layout')) {
          setHasNoLayout(true);
          return;
        }
        if (typeof window !== 'undefined' && localStorage.getItem('ancstra-tree-layout')) {
          const stored = localStorage.getItem('ancstra-tree-layout');
          if (stored) {
            const { positions } = parseLayoutData(stored);
            const positioned = applyPositionMap(rawNodes, positions);
            setNodes(positioned.map(n => n.type === 'person' ? { ...n, data: { ...n.data, nodeStyle: effectiveNodeStyle, showDates: prefs.showDates, showLivingIndicator: prefs.showLivingIndicator, showCitations: prefs.showCitations } } : n));
            fetch('/api/layouts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: 'Default', layoutData: stored, isDefault: true }),
            })
              .then((r) => r.json())
              .then((layout) => {
                setActiveLayoutId(layout.id);
                setActiveLayoutName('Default');
                setLayouts([{ id: layout.id, name: 'Default', isDefault: true }]);
              });
            localStorage.removeItem('ancstra-tree-layout');
          }
        }
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Helper to refresh the layouts list
  const refreshLayouts = useCallback(() => {
    fetch('/api/layouts')
      .then((r) => r.json())
      .then((data) => setLayouts(data.layouts ?? []));
  }, []);

  // Save the cards a drag (or the arrow keys) moved, and only those.
  const handleNodesChange: OnNodesChange = useCallback(
    (changes) => {
      onNodesChange(changes);
      const moving: Record<string, Point> = {};
      const moved: Record<string, Point> = {};
      for (const c of changes) {
        if (c.type !== 'position' || !c.position) continue;
        // Drafts and group frames are not part of a layout.
        if (getNode(c.id)?.type === 'person') (c.dragging ? moving : moved)[c.id] = { x: c.position.x, y: c.position.y };
      }
      showDragToOthers(moving, false);
      showDragToOthers(moved, true);
      layoutSaver.move(moved);
      liveLayout.moved(Object.keys(moved));
    },
    [onNodesChange, getNode, showDragToOthers, layoutSaver, liveLayout],
  );

  const canAddParents = useHasPermission('family:create');
  const openSiblingsMenu = useCallback((event: React.MouseEvent, node: Node) => {
    if (!canAddParents) return;
    // Anchor to the marker: a click from the keyboard has no pointer position.
    const marker = (event.target as Element).closest('.react-flow__node') ?? event.currentTarget;
    const rect = (marker.querySelector('button') ?? marker).getBoundingClientRect();
    const { familyId, siblingIds, someParentsKnown } = node.data as {
      familyId: string; siblingIds: string[]; someParentsKnown: boolean;
    };
    setContextMenu({
      x: rect.left,
      y: rect.bottom,
      surface: { kind: 'siblings', familyId, siblingIds, someParentsKnown },
      selectionIds: [],
    });
  }, [canAddParents]);

  const onNodeClick = useCallback(
    (event: React.MouseEvent, node: Node) => {
      if (node.type === 'unknownParents') {
        openSiblingsMenu(event, node);
        return;
      }
      setContextMenu(null);
      // Shift+click only adds to / removes from the selection.
      if (event.shiftKey) return;
      const person = treeData.persons.find((p) => p.id === node.id);
      if (person) onSelectPerson(person);
      // Phones: the detail sheet rises over the lower part of the screen at
      // its peek height, so move the tapped card into the middle of what is
      // still visible above it, keeping the current zoom.
      if (isMobile) {
        const pane = (event.currentTarget as HTMLElement | null)?.closest('.react-flow');
        if (!pane) return;
        const rect = pane.getBoundingClientRect();
        const sheetTop = window.innerHeight * (1 - MOBILE_SHEET_PEEK);
        const visibleBottom = Math.min(rect.bottom, sheetTop);
        const targetY = (rect.top + visibleBottom) / 2;
        const { zoom } = reactFlow.getViewport();
        const shift = (rect.top + rect.height / 2 - targetY) / zoom;
        const w = node.measured?.width ?? node.width ?? 0;
        const h = node.measured?.height ?? node.height ?? 0;
        reactFlow.setCenter(node.position.x + w / 2, node.position.y + h / 2 + shift, { zoom, duration: 250 });
      }
    },
    [treeData, onSelectPerson, isMobile, reactFlow, openSiblingsMenu],
  );

  const onNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: Node) => {
      event.preventDefault();
      if (node.type === 'unknownParents') {
        openSiblingsMenu(event, node);
        return;
      }
      // If the right-clicked node is part of a multi-selection, preserve the
      // whole selection so the multi-select menu surfaces. Otherwise reset
      // selection to just this node — the standard OS pattern, and ensures
      // any subsequent bulk action targets exactly what the user expects.
      const allNodes = reactFlow.getNodes();
      const currentSelection = allNodes.filter((n) => n.selected).map((n) => n.id);
      let selectionIds: string[];
      if (node.selected && currentSelection.length > 1) {
        selectionIds = currentSelection;
      } else {
        setNodes((nds) =>
          nds.map((n) => ({ ...n, selected: n.id === node.id })),
        );
        selectionIds = [node.id];
      }
      setContextMenu({
        x: event.clientX,
        y: event.clientY,
        surface: { kind: 'node', nodeId: node.id },
        selectionIds,
      });
    },
    [reactFlow, setNodes, openSiblingsMenu],
  );

  const onEdgeContextMenu = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      event.preventDefault();
      setContextMenu({
        x: event.clientX,
        y: event.clientY,
        surface: {
          kind: 'edge',
          edgeId: edge.id,
          edgeType: edge.type as string,
          edgeFamilyId: (edge.data as { familyId?: string })?.familyId,
          edgeChildId: edge.type === 'parentChild' ? edge.target : undefined,
          edgeValidationStatus: (edge.data as { validationStatus?: string })?.validationStatus,
        },
        selectionIds: [],
      });
    },
    [],
  );

  const onPaneContextMenu = useCallback(
    (event: React.MouseEvent | MouseEvent) => {
      event.preventDefault();
      setContextMenu({
        x: event.clientX,
        y: event.clientY,
        surface: { kind: 'pane' },
        selectionIds: [],
      });
    },
    [],
  );

  const onPaneClick = useCallback(() => setContextMenu(null), []);

  // ── Auto layout ──────────────────────────────────────────────────────
  // Moves the cards to a fresh family layout. Only positions change: drafts,
  // filter dimming, data-quality badges and selection stay as they are.
  // Cards glide to their new place, the view refits, and a toast offers
  // Undo, because the run replaces the user's own arrangement.
  const tAutoLayout = useTranslations('tree.autoLayout');
  // Read when a save runs: the first auto layout creates the layout, and
  // an Undo after it must update that one.
  const getActiveLayoutId = useLatest(activeLayoutId);

  // Saves an arrangement to the active layout, or creates the default layout
  // when there is none yet.
  const saveLayoutPositions = useCallback(
    async (positions: Record<string, Point>, fan: FanHub | null, style: NodeStyle) => {
      if (!canSaveLayout) return;
      if (getActiveLayoutId()) {
        if (!(await layoutSaver.save({ positions, fan, nodeStyle: style }))) toast.error(tAutoLayout('saveFailed'));
        return;
      }
      try {
        const res = await fetch('/api/layouts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
          body: JSON.stringify({
            name: 'Default',
            // `positions` may be some of the cards; a new layout has them all.
            layoutData: serializeLayoutData(
              { ...extractPositions(getNodes().filter((n) => n.type === 'person')), ...positions }, fan, style, cardColors,
            ),
            isDefault: true,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const layout = (await res.json()) as { id: string };
        setActiveLayoutId(layout.id);
        setActiveLayoutName('Default');
        refreshLayouts();
      } catch {
        toast.error(tAutoLayout('saveFailed'));
      }
    },
    [canSaveLayout, getActiveLayoutId, layoutSaver, refreshLayouts, tAutoLayout, cardColors, getNodes],
  );

  // Rows (the family layout) or the same rows bent into a fan. Both glide
  // the cards, refit the view, save, and offer Undo, which also brings back
  // the arrangement's shape.
  const arrange = useCallback((shape: 'rows' | 'fan', { announce = true, style = effectiveNodeStyle }: { announce?: boolean; style?: NodeStyle } = {}) => {
    let laid = applyDagreLayout(
      rawNodes,
      rawEdges,
      showGaps ? 82 : undefined,
      style,
      { genealogicalOrdering },
    );
    let hub: FanHub | null = null;
    if (shape === 'rows' && unlinkedOnly) {
      laid = arrangeUnlinked(laid, getNodes(), style);
      hub = getFanHub();
    } else if (shape === 'fan') {
      // Unlinked people are not part of the fan: they stay in rows below it.
      const aside = laid.filter(isUnlinkedNode);
      const inFan = aside.length < laid.length ? laid.filter((n) => !isUnlinkedNode(n)) : laid;
      const bent = bendIntoFan(inFan, cardSpacing(style));
      laid = inFan === laid ? bent.nodes : [...bent.nodes, ...placeBelow(bent.nodes, aside, style)];
      hub = bent.hub;
    }
    const target = new Map(laid.map((n) => [n.id, n.position] as const));
    const before = getNodes().filter((n) => target.has(n.id));
    const previous = new Map(before.map((n) => [n.id, n.position] as const));
    const previousHub = getFanHub();
    const fit = () =>
      fitView(isMobile ? { ...MOBILE_FIT, duration: 300 } : { padding: 0.2, duration: 300 });

    setFanHub(hub);
    moveNodesTo(target, fit);
    void saveLayoutPositions(extractPositions(laid), hub, style);
    if (!announce) return;
    toast(tAutoLayout(shape === 'fan' ? 'doneFan' : 'done'), {
      id: 'tree-auto-layout',
      action: {
        label: tAutoLayout('undo'),
        onClick: () => {
          setFanHub(previousHub);
          moveNodesTo(previous, fit);
          void saveLayoutPositions(extractPositions(before), previousHub, style);
        },
      },
    });
  }, [rawNodes, rawEdges, showGaps, effectiveNodeStyle, genealogicalOrdering, getNodes, getFanHub, fitView, isMobile, moveNodesTo, saveLayoutPositions, tAutoLayout, unlinkedOnly]);

  const handleAutoLayout = useCallback(() => arrange('rows'), [arrange]);
  const handleFanLayout = useCallback(() => arrange('fan'), [arrange]);

  const handleNodeStyleChange = useCallback((style: NodeStyle) => {
    // Capture the current mode BEFORE setNodeStyle commits — rescaling
    // needs both endpoints of the transition. effectiveNodeStyle accounts
    // for mobile (which always renders as compact regardless of pref).
    const prevStyle: NodeStyle = effectiveNodeStyle;
    setNodeStyle(style);
    writeNodeStylePreference(style);
    // A fan is laid out again for the new card size: the spacing fixes
    // below work on rows.
    if (getFanHub() && !isMobile) {
      setNodes((nds) => nds.map((n) => n.type === 'person' ? { ...n, data: { ...n.data, nodeStyle: style } } : n));
      arrange('fan', { announce: false, style });
      return;
    }
    const change: LayoutChange = { nodeStyle: style };
    let positions: Record<string, Point> = {};
    if (userPrefs?.treeAutoSpread ?? true) {
      // Two-pass spacing on mode switch:
      //   1. rescale — uniform scale around the global centroid by the
      //      ratio of expected sibling strides (144/320 going wide→compact,
      //      320/144 going compact→wide). Preserves the relative offset
      //      between every pair of nodes, so a parent stays aligned with
      //      its child and a singleton grandparent stays above its
      //      descendant.
      //   2. relax — pushes apart any post-scale overlaps. Pair stride
      //      and sibling stride scale at slightly different ratios (the
      //      pair ratio is ~0.514 vs sibling 0.531), so compact→wide can
      //      land partner gaps ~9px tighter than the partnerGap minimum;
      //      relax fixes that. Wide→compact leaves pair gaps ~5px wider
      //      than ideal which is visually imperceptible — no tighten pass
      //      needed (a tighten with re-centering would re-introduce the
      //      cross-rank misalignment we just spent rescale to avoid).
      const cards = getNodes().filter((n) => n.type !== 'groupFrame' && n.type !== 'groupChip' && n.type !== 'unknownParents');
      const spaced = relaxOverlapsByRank(rescaleSpacingByMode(cards, prevStyle, style), edges, style);
      positions = Object.fromEntries(spaced.map((n) => [n.id, n.position]));
      change.positions = extractPositions(spaced);
    }
    // The size and its spacing are one change for everyone on this layout.
    void layoutSaver.save(change).then((ok) => {
      if (!ok) toast.error(tAutoLayout('saveFailed'));
    });
    setNodes((nds) => nds.map((n) => ({
      ...n,
      position: positions[n.id] ?? n.position,
      ...(n.type === 'person' ? { data: { ...n.data, nodeStyle: style } } : {}),
    })));
    setTimeout(() => fitView(isMobile ? { ...MOBILE_FIT, duration: 300 } : { padding: 0.2, duration: 300 }), 50);
  }, [isMobile, getNodes, setNodes, fitView, edges, layoutSaver, userPrefs?.treeAutoSpread, effectiveNodeStyle, getFanHub, arrange, tAutoLayout]);

  const handleLoadLayout = useCallback(
    (id: string) => {
      layoutSaver.flush();
      fetch(`/api/layouts/${id}`)
        .then((r) => r.json())
        .then((layout) => {
          const saved = parseLayoutData(layout.layoutData);
          const { positions, fan, nodeStyle: savedStyle, colors } = saved;
          liveLayout.opened(saved);
          setCardColors(colors ?? {});
          // Loading a saved layout moves the cards and sets their size, which
          // the positions are spaced for. Filters and drafts stay as they
          // are. People the layout doesn't know go beside their relatives by
          // the auto-layout rules.
          const style = isMobile ? 'compact' : savedStyle ?? nodeStyle;
          if (!isMobile) {
            setFanHub(fan ?? null);
            setNodeStyle(style);
          }
          const laid = applyDagreLayout(rawNodes, rawEdges, showGaps ? 82 : undefined, style, { genealogicalOrdering });
          // Phones keep their compact auto-layout (see initialNodes).
          const target = isMobile ? laid : withSavedPositions(laid, positions, rawEdges, cardSpacing(style));
          moveNodesTo(new Map(target.map((n) => [n.id, n.position] as const)), () =>
            fitView(isMobile ? { ...MOBILE_FIT, duration: 300 } : { padding: 0.2, duration: 300 }),
          );
          setActiveLayoutId(layout.id);
          setActiveLayoutName(layout.name);
        });
    },
    [rawNodes, rawEdges, genealogicalOrdering, showGaps, isMobile, nodeStyle, moveNodesTo, fitView, layoutSaver, liveLayout],
  );

  // Someone created, renamed or deleted a layout.
  useLiveChanges((changes) => {
    if (!changes.some((c) => c.kind === 'layouts' && !c.own)) return;
    void fetch('/api/layouts').then((r) => (r.ok ? r.json() : null)).then((data: { layouts: typeof layouts } | null) => {
      if (!data) return;
      setLayouts(data.layouts);
      const active = getActiveLayoutId();
      const open = data.layouts.find((l) => l.id === active);
      if (open) setActiveLayoutName(open.name);
      else if (active) closeDeletedLayout();
      // The family's first layout: from here on everyone works on it.
      else if (!isMobile && layouts.length === 0) {
        const first = data.layouts.find((l) => l.isDefault);
        if (first) handleLoadLayout(first.id);
      }
    }).catch(() => {});
  });

  // First visit to a tree nobody has arranged yet: save what auto layout
  // produced. From then on cards stay where they are, on reload and when
  // people are added, and drags have a layout to be saved to.
  const firstSaveRef = useRef(false);
  useEffect(() => {
    if (!hasNoLayout || role === null || !canSaveLayout || firstSaveRef.current) return;
    // The canvas also holds group frames and markers.
    const positions = extractPositions(getNodes().filter((n) => n.type === 'person'));
    if (Object.keys(positions).length === 0) return;
    firstSaveRef.current = true;
    // Auto Layout may have been pressed, and saved, in the meantime.
    if (getActiveLayoutId()) return;
    fetch('/api/layouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
      body: JSON.stringify({ name: 'Default', layoutData: serializeLayoutData(positions, getFanHub(), effectiveNodeStyle), isDefault: true, onlyFirst: true }),
    })
      .then(async (r) => {
        if (!r.ok) return;
        const layout = (await r.json()) as { id: string; name: string };
        if (getActiveLayoutId()) return;
        if (r.status === 201) {
          setActiveLayoutId(layout.id);
          setActiveLayoutName(layout.name);
        } else {
          // Someone else was first: work on theirs.
          handleLoadLayout(layout.id);
        }
        refreshLayouts();
      })
      // Nothing is lost: the next visit tries again.
      .catch(() => undefined);
  }, [hasNoLayout, role, canSaveLayout, getActiveLayoutId, getNodes, getFanHub, effectiveNodeStyle, handleLoadLayout, refreshLayouts]);

  const handleSaveAsNew = useCallback(() => {
    const name = prompt('Layout name:');
    if (!name) return;
    // The canvas also holds group frames, which are not part of a layout.
    const people = getNodes().filter((n) => n.type === 'person');
    fetch('/api/layouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
      body: JSON.stringify({ name, layoutData: serializeLayoutData(extractPositions(people), getFanHub(), nodeStyle, cardColors) }),
    })
      .then((r) => r.json())
      .then((layout) => {
        setActiveLayoutId(layout.id);
        setActiveLayoutName(name);
        refreshLayouts();
        toast.success(`Layout "${name}" saved`);
      });
  }, [getNodes, refreshLayouts, getFanHub, nodeStyle, cardColors]);

  // Gives cards a colour, or takes it off, for everyone on this layout.
  const handleSetCardColor = useCallback((personIds: string[], color: TreeGroupColor | null) => {
    const layoutId = getActiveLayoutId();
    if (!layoutId) return;
    const paint = (colors: CardColors, ids: string[], as: (id: string) => TreeGroupColor | null | undefined) => {
      const next = { ...colors };
      for (const id of ids) {
        const c = as(id);
        if (c) next[id] = c;
        else delete next[id];
      }
      return next;
    };
    setCardColors((colors) => paint(colors, personIds, () => color));
    void layoutSaver.saveColors(layoutId, Object.fromEntries(personIds.map((id) => [id, color]))).then((ok) => {
      if (ok) return;
      toast.error(tLayout('colorFailed'), { id: 'tree-card-color' });
      // Show what is saved again, except where something newer has come in.
      if (getActiveLayoutId() === layoutId) {
        setCardColors((colors) => paint(colors, personIds.filter((id) => (colors[id] ?? null) === color), (id) => cardColors[id]));
      }
    });
  }, [cardColors, getActiveLayoutId, layoutSaver, tLayout]);

  const handleUpdateLayout = useCallback(() => {
    if (!activeLayoutId) {
      toast.error('No active layout to update');
      return;
    }
    const people = getNodes().filter((n) => n.type === 'person');
    void layoutSaver.save({ positions: extractPositions(people), fan: getFanHub(), nodeStyle }).then((ok) => {
      if (ok) toast.success('Layout updated');
      else toast.error(tAutoLayout('saveFailed'));
    });
  }, [activeLayoutId, getNodes, getFanHub, layoutSaver, nodeStyle, tAutoLayout]);

  const handleSetDefault = useCallback(() => {
    if (!activeLayoutId) return;
    fetch(`/api/layouts/${activeLayoutId}/default`, { method: 'PUT', headers: ownWriteHeaders() }).then(() => {
      refreshLayouts();
      toast.success('Default layout set');
    });
  }, [activeLayoutId, refreshLayouts]);

  const handleRenameLayout = useCallback(() => {
    if (!activeLayoutId) return;
    const newName = prompt('New layout name:', activeLayoutName ?? '');
    if (!newName) return;
    fetch(`/api/layouts/${activeLayoutId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
      body: JSON.stringify({ name: newName }),
    }).then(() => {
      setActiveLayoutName(newName);
      refreshLayouts();
      toast.success(`Layout renamed to "${newName}"`);
    });
  }, [activeLayoutId, activeLayoutName, refreshLayouts]);

  const handleDeleteLayout = useCallback(() => {
    if (!activeLayoutId) return;
    if (!confirm('Delete this layout?')) return;
    fetch(`/api/layouts/${activeLayoutId}`, { method: 'DELETE', headers: ownWriteHeaders() }).then(() => {
      setActiveLayoutId(null);
      setActiveLayoutName(null);
      refreshLayouts();
      toast.success('Layout deleted');
    });
  }, [activeLayoutId, refreshLayouts]);

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const onDrop = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    const transfer = event.dataTransfer.getData('application/ancstra');
    if (!transfer) return;

    const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const draftId = `draft-${Date.now()}`;

    if (transfer === 'new-person') {
      setNodes((nds) => [
        ...nds,
        {
          id: draftId,
          type: 'draftPerson',
          position,
          data: {
            onSave: (personId: string) => {
              // The new person appears where the draft card was left.
              const at = getNodes().find((node) => node.id === draftId)?.position ?? position;
              pinPendingPosition(personId, at);
              setNodes((n) => n.filter((node) => node.id !== draftId));
              router.refresh();
            },
            onCancel: () => {
              setNodes((n) => n.filter((node) => node.id !== draftId));
            },
          },
        },
      ]);
    } else if (transfer.startsWith('factsheet:')) {
      const factsheetId = transfer.slice('factsheet:'.length);
      setNodes((nds) => [
        ...nds,
        {
          id: draftId,
          type: 'draftFactsheet',
          position,
          data: {
            factsheetId,
            onPromoted: () => {
              setNodes((n) => n.filter((node) => node.id !== draftId));
              router.refresh();
            },
            onCancel: () => {
              setNodes((n) => n.filter((node) => node.id !== draftId));
            },
          },
        },
      ]);
    }

    if (paletteOpen) onTogglePalette();
  }, [screenToFlowPosition, getNodes, setNodes, router, paletteOpen, onTogglePalette, pinPendingPosition]);

  // Restrict handle pairing: bottom→top (parent-child), right→left (spouse)
  const isValidConnection = useCallback((connection: Edge | Connection) => {
    const { source, target, sourceHandle, targetHandle } = connection;
    if (!source || !target || source === target) return false;
    // Spouse: right source → left target only
    if (sourceHandle === 'right') return targetHandle === 'left';
    // Parent-child: default source (bottom) → default target (top) only
    if (!sourceHandle) return !targetHandle;
    return false;
  }, []);

  const linkPersons = useCallback(async (
    source: string,
    target: string,
    isSpouse: boolean,
    siblings?: { familyId: string; siblingIds: string[] },
  ) => {
    const type = isSpouse ? 'spouse' as const : 'parentChild' as const;

    if (connectionLock.isLocked(source, target, type)) {
      toast.info('Connection already in progress...');
      return;
    }

    const currentTreeData = treeDataRef.current;
    const sourcePerson = currentTreeData.persons.find((p) => p.id === source);
    const targetPerson = currentTreeData.persons.find((p) => p.id === target);
    const sourceName = sourcePerson ? `${sourcePerson.givenName} ${sourcePerson.surname}` : 'Person';
    const targetName = targetPerson ? `${targetPerson.givenName} ${targetPerson.surname}` : 'Person';
    const linkLabel = isSpouse ? 'Spouse' : 'Parent → Child';

    connectionLock.lock(source, target, type);
    const toastId = toast.loading(`Linking ${linkLabel}: ${sourceName} — ${targetName}`);

    // Add pending edge immediately for visual feedback
    const pendingId = `pending-${Date.now()}`;
    const pendingEdge: Edge = isSpouse
      ? { id: pendingId, type: 'partner', source, target, sourceHandle: 'right', targetHandle: 'left', data: { familyId: '', pending: true, optimistic: true } }
      : { id: pendingId, type: 'parentChild', source, target, data: { validationStatus: 'confirmed', familyId: '', pending: true, optimistic: true } };
    setEdges(eds => [...eds, pendingEdge]);

    let lone: LoneChildren[] = [];
    try {
      if (isSpouse) {
        const res = await fetch('/api/families', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
          body: JSON.stringify({ partner1Id: source, partner2Id: target }),
        });
        if (!res.ok) {
          setEdges(eds => eds.filter(e => e.id !== pendingId));
          toast.error(classifyApiError(res), { id: toastId });
          return;
        }
        const family = await res.json() as { id: string; loneChildren?: LoneChildren[] };
        lone = family.loneChildren ?? [];
        // Replace pending edge with confirmed edge
        setEdges(eds => eds.filter(e => e.id !== pendingId).concat({
          id: `partner-${family.id}`,
          type: 'partner',
          source,
          target,
          sourceHandle: 'right',
          targetHandle: 'left',
          data: { familyId: family.id, optimistic: true },
        }));
      } else {
        const res = await fetch('/api/families/with-child', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
          body: JSON.stringify({ parentId: source, childId: target, ...siblings }),
        });
        if (!res.ok) {
          setEdges(eds => eds.filter(e => e.id !== pendingId));
          const body = res.status === 409 || res.status === 400
            ? await res.json().catch(() => null) as { error?: string } | null
            : null;
          toast.error(body?.error ?? classifyApiError(res), { id: toastId });
          return;
        }
        const { familyId } = await res.json();
        // Replace pending edge with confirmed edge
        setEdges(eds => eds.filter(e => e.id !== pendingId).concat({
          id: `pc-${source}-${target}`,
          type: 'parentChild',
          source,
          target,
          data: { validationStatus: 'confirmed', familyId, optimistic: true },
        }));
      }
      toast.success(isSpouse ? 'Spouse linked' : 'Parent-child linked', { id: toastId });
      offerLoneChildren(
        lone,
        (id) => (id === source ? sourceName : targetName),
        {
          question: (v) => tRelatives('loneChildren', v),
          action: tRelatives('loneChildrenAction'),
          done: (v) => tRelatives('loneChildrenDone', v),
          failed: tRelatives('loneChildrenFailed'),
        },
        () => router.refresh(),
      );
      router.refresh();
    } catch {
      setEdges(eds => eds.filter(e => e.id !== pendingId));
      toast.error('Network error — check your connection', { id: toastId });
    }
    finally { connectionLock.unlock(source, target, type); }
  }, [setEdges, connectionLock, router, tRelatives]);

  const onConnect = useCallback((connection: Connection) => {
    const { source, target, sourceHandle, targetHandle } = connection;
    if (!source || !target) return;
    const isSpouse = sourceHandle === 'right' && targetHandle === 'left';

    const { persons, families, childLinks } = treeDataRef.current;
    const validation = validateConnection(treeDataRef.current, source, target, isSpouse ? 'spouse' : 'parentChild');
    if (!validation.valid) {
      toast.error(validation.error ?? 'Invalid connection');
      return;
    }

    if (!isSpouse) {
      const byId = new Map(persons.map((p) => [p.id, p]));
      const ifVisible = (id: string | null) => (id && byId.has(id) ? id : null);
      const family = familyAwaitingParent(
        families.map((f) => ({
          id: f.id,
          partner1Id: ifVisible(f.partner1Id),
          partner2Id: ifVisible(f.partner2Id),
          childIds: childLinks.filter((l) => l.familyId === f.id && byId.has(l.personId)).map((l) => l.personId),
        })),
        target,
      );
      const parent = byId.get(source);
      const child = byId.get(target);
      if (family && family.childIds.length > 1 && parent && child) {
        setParentPrompt({ parent, child, familyId: family.id });
        return;
      }
    }
    void linkPersons(source, target, isSpouse);
  }, [linkPersons]);

  // Relationship deletes wait 5 s for Undo. While waiting, the edge is
  // hidden through `deletionState` rather than removed from `edges`, so a
  // router.refresh in the meantime can't bring it back. After the server
  // confirms, it stays hidden until fresh tree data arrives (value = the
  // treeData it was deleted against). Leaving the page sends pending
  // deletes immediately instead of dropping them.
  type PendingDelete = {
    timeoutId: ReturnType<typeof setTimeout>;
    run: (keepalive: boolean) => Promise<void>;
  };
  const pendingDeletesRef = useRef(new Map<string, PendingDelete>());
  const [deletionState, setDeletionState] = useState<ReadonlyMap<string, TreeData | null>>(
    () => new Map(),
  );
  const [partnerDeleteConfirm, setPartnerDeleteConfirm] = useState<{
    edge: Edge;
    childCount: number;
  } | null>(null);

  const setDeletion = useCallback((ids: readonly string[], value: TreeData | null | undefined) => {
    setDeletionState((prev) => {
      const next = new Map(prev);
      for (const id of ids) {
        if (value === undefined) next.delete(id);
        else next.set(id, value);
      }
      return next;
    });
  }, []);

  const scheduleDelete = useCallback((edge: Edge, url: string, alsoHide: readonly string[] = []) => {
    const ids = [edge.id, ...alsoHide];
    setDeletion(ids, null);

    const run = async (keepalive: boolean) => {
      pendingDeletesRef.current.delete(edge.id);
      try {
        const res = await fetch(url, { method: 'DELETE', headers: ownWriteHeaders(), keepalive });
        if (keepalive) return;
        if (!res.ok && res.status !== 404) {
          toast.error(classifyApiError(res));
          setDeletion(ids, undefined);
        } else {
          setDeletion(ids, treeDataRef.current);
          router.refresh();
        }
      } catch {
        if (keepalive) return;
        toast.error('Network error — check your connection');
        setDeletion(ids, undefined);
      }
    };

    const timeoutId = setTimeout(() => { void run(false); }, 5000);
    pendingDeletesRef.current.set(edge.id, { timeoutId, run });

    toast('Relationship removed', {
      duration: 5000,
      action: {
        label: 'Undo',
        onClick: () => {
          const pending = pendingDeletesRef.current.get(edge.id);
          if (!pending) return;
          clearTimeout(pending.timeoutId);
          pendingDeletesRef.current.delete(edge.id);
          setDeletion(ids, undefined);
        },
      },
    });
  }, [setDeletion, router]);

  const deleteRelationship = useCallback((edge: Edge) => {
    const familyId = (edge.data as { familyId?: string })?.familyId;
    if (!familyId) return;
    if (edge.type === 'partner') {
      // Removing a couple with children also removes the children's links to
      // both parents, so ask first.
      const childCount = treeDataRef.current.childLinks
        .filter((cl) => cl.familyId === familyId).length;
      if (childCount > 0) {
        setPartnerDeleteConfirm({ edge, childCount });
        return;
      }
      scheduleDelete(edge, `/api/families/${familyId}`);
    } else if (edge.type === 'parentChild' || edge.type === 'sibling') {
      scheduleDelete(edge, `/api/families/${familyId}/children/${edge.target}`);
    }
  }, [scheduleDelete]);

  const confirmPartnerDelete = useCallback(() => {
    if (!partnerDeleteConfirm) return;
    const { edge } = partnerDeleteConfirm;
    const familyId = (edge.data as { familyId?: string })?.familyId;
    setPartnerDeleteConfirm(null);
    if (!familyId) return;
    const childEdgeIds = edges
      .filter((e) => e.type === 'parentChild' && (e.data as { familyId?: string })?.familyId === familyId)
      .map((e) => e.id);
    scheduleDelete(edge, `/api/families/${familyId}?withChildren=true`, childEdgeIds);
  }, [partnerDeleteConfirm, edges, scheduleDelete]);

  // Send pending deletes when the page goes away (tab close, navigation)
  // rather than cancelling them: the toast already told the user it's done.
  useEffect(() => {
    const pending = pendingDeletesRef.current;
    const flush = () => {
      for (const p of [...pending.values()]) {
        clearTimeout(p.timeoutId);
        void p.run(true);
      }
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  // "Where am I": persisted home person + session trail of jumped-to people.
  // Whom search, the trail and the home button can jump to. People hidden on
  // the tree are among them: jumping there brings them back.
  const reachable = useMemo(
    () => (unlinkedOnly && shownIds ? treeData.persons.filter((p) => shownIds.has(p.id)) : treeData.persons),
    [treeData, unlinkedOnly, shownIds],
  );
  const personIdSet = useMemo(() => new Set(reachable.map((p) => p.id)), [reachable]);
  const personsById = useMemo(
    () => new Map(treeData.persons.map((p) => [p.id, p] as const)),
    [treeData],
  );
  const nav = useTreeNavigation(personIdSet);
  const { recordVisit, homePersonId, setHomePerson } = nav;
  const [jumpOpen, setJumpOpen] = useState(false);
  // Set when a trail crumb is clicked so revisiting from the trail doesn't
  // reorder it (the focus effect below would otherwise record the visit).
  const skipTrailRecordRef = useRef<string | null>(null);

  // Focus on person when focusPersonId is provided (e.g. from /tree?focus=...)
  // focusKey allows re-triggering the effect for the same person (e.g. tapping same family member)
  // New tree data alone must not: someone else's edit would pull the view back here.
  const getPersons = useLatest(treeData.persons);
  const focusLoaded = treeData.persons.some((p) => p.id === focusPersonId);
  useEffect(() => {
    if (!focusPersonId || !focusLoaded) return;
    // Small delay to let React Flow render nodes first
    const timer = setTimeout(() => {
      fitView({ nodes: [{ id: focusPersonId }], duration: 500, padding: 0.5 });
      if (skipTrailRecordRef.current === focusPersonId) {
        skipTrailRecordRef.current = null;
      } else {
        recordVisit(focusPersonId);
      }
      // On mobile, the parent already set selectedPerson via handleFocusNode
      if (!isMobile) {
        const person = getPersons().find((p) => p.id === focusPersonId);
        if (person) onSelectPerson(person);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [focusPersonId, focusKey, focusLoaded, fitView, getPersons, isMobile, recordVisit]);

  // Branch-coloring root tracks the *last* single-person selection on the
  // canvas — sticky semantics. Once the user has clicked a person, that
  // anchor persists across deselects and multi-selects until the next
  // single-click replaces it. Only the `length === 1` branch ever writes
  // here; deselects and multi-selects intentionally leave the anchor
  // untouched so paternal/maternal coloring stays stable while the user
  // explores. On initial mount with no selection ever made, this stays
  // `undefined` and the coloring falls back to URL `focusPersonId`.
  const [branchSelectedPersonId, setBranchSelectedPersonId] = useState<
    string | undefined
  >();

  const handleSelectionChange = useCallback(
    (params: { nodes: Node[]; edges: Edge[] }) => {
      const persons = params.nodes.filter((n) => n.type === 'person');
      if (persons.length === 1) {
        setBranchSelectedPersonId(persons[0].id);
      }
      // length === 0 (deselect) or > 1 (multi-select): keep the last
      // single-selection sticky. Do NOT clear.
    },
    [],
  );

  // Coloring: derived from prefs.coloring + (sticky single selection ??
  // focusPersonId) + treeData. Empty map for 'off' (and 'branch' without a
  // root). The selection-driven override only applies in 'branch' mode —
  // generation depth keeps its existing focus-anchored semantics.
  const branchColoringRoot =
    prefs.coloring === 'branch' && branchSelectedPersonId
      ? branchSelectedPersonId
      : focusPersonId;
  const coloringMap = useMemo(
    () => computeColoringMap(treeData, prefs.coloring, branchColoringRoot),
    [treeData, prefs.coloring, branchColoringRoot],
  );

  // Person ids that have at least one open AI proposal pointing at them.
  // Used to evaluate the canvas's "AI proposals open" filter against the
  // already-loaded proposed-relationship list (no extra fetch). When
  // `proposedRelationships` is undefined the set is empty and applyFilters
  // makes the dimension a silent no-op.
  const proposedPersonIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of proposedRelationships ?? []) {
      ids.add(p.person1Id);
      ids.add(p.person2Id);
    }
    return ids;
  }, [proposedRelationships]);

  // Apply filters, quality data, and nodeStyle in a single pass
  useEffect(() => {
    setNodes(nds => applyFilters(nds, filters, proposedPersonIds).map(node => {
      if (node.type !== 'person') return node;
      const q = qualityData.get(node.id);
      return {
        ...node,
        data: {
          ...node.data,
          nodeStyle: effectiveNodeStyle,
          showGaps,
          qualityScore: q?.score ?? 0,
          missingFields: q?.missingFields ?? [],
          showDates: prefs.showDates,
          showLivingIndicator: prefs.showLivingIndicator,
          showCitations: prefs.showCitations,
        },
      };
    }));
  }, [filters, proposedPersonIds, showGaps, qualityData, effectiveNodeStyle, setNodes, prefs.showDates, prefs.showLivingIndicator, prefs.showCitations]);

  // Surname-branch highlight: compute the patrilineal-component membership
  // for the currently active surname. Empty set when no surname is active,
  // which makes the downstream decoration loop a cheap no-op.
  const surnameHighlightSet = useMemo(
    () => computeSurnameHighlightSet(treeData, activeHighlightSurname),
    [treeData, activeHighlightSurname],
  );
  const isSurnameHighlightActive = !!activeHighlightSurname;

  // Render-phase decoration: inject coloring fields onto every person node,
  // and leave out people who aren't in `shownIds` (Show ancestors only / Show
  // descendants only, or unconfirmed without a link) by setting xyflow's native `hidden` on persons outside the visible
  // set. Drafts are intentionally never hidden — they're transient and
  // shouldn't disappear when the user pins a topology anchor. This keeps
  // tones + style stable across auto-layout, drag, and other state
  // mutations (mirrors the pattern used by `filteredEdges` below).
  const handleInit = useCallback(
    (instance: { fitView: typeof fitView }) => {
      void instance.fitView(isMobile ? MOBILE_FIT : undefined);
    },
    [isMobile],
  );
  const personGeometry = personNodeGeometry(effectiveNodeStyle);
  const decoratedNodes = useMemo(
    () => nodes.map((n) => {
      if (n.type !== 'person') return n;
      const hidden = shownIds != null && !shownIds.has(n.id);
      // Surname highlight axis. Three modes diverge here:
      // - overlay: matches get the accent ring (rendered in person-node);
      //   non-matches dim hard (opacity 0.3, click-blocked).
      // - replace: matches get the spotlight tone (overrides coloring);
      //   non-matches go neutral and dim.
      // - fadeOut: matches stay exactly as baseline (no ring, no tone
      //   change); non-matches are softly faded (grayscale + opacity 0.5,
      //   click-preserved). The "subtractive" mode.
      // When the feature is off, surnameHighlight stays undefined and the
      // node renders normally.
      let surnameHighlight: 'match' | 'nonmatch' | 'fadeNonmatch' | undefined;
      // A colour someone gave this card beats the automatic colouring.
      const cardColor = cardColors[n.id];
      let coloringTone = cardColor ? cardTone(cardColor) : coloringMap.get(n.id);
      if (isSurnameHighlightActive) {
        const isMatch = surnameHighlightSet.has(n.id);
        if (highlightStyle === 'fadeOut') {
          // Matches: leave everything baseline. Non-matches: mark for the
          // soft grayscale treatment in person-node.
          if (!isMatch) surnameHighlight = 'fadeNonmatch';
        } else if (isMatch) {
          surnameHighlight = 'match';
          if (highlightStyle === 'replace') {
            coloringTone = SURNAME_TONE;
          }
        } else {
          surnameHighlight = 'nonmatch';
          if (highlightStyle === 'replace') {
            // Replace mode: non-matches go neutral so the spotlight tone
            // is the only color on the canvas.
            coloringTone = undefined;
          }
        }
      }
      // Active-thread overlay axis. Independent of surname highlight — both
      // can be active simultaneously. When the overlay is null the field stays
      // undefined and person-node treats it as a no-op.
      // Scrubber: only mark a node as 'highlighted' when its earliest event
      // is at or before the current scrubber timestamp; otherwise the node
      // is dimmed (the journey hasn't reached it yet).
      let threadOverlay: 'highlighted' | 'dimmed' | undefined;
      if (threadOverlayData) {
        const isTouched = threadOverlayData.touchedPersonIds.has(n.id);
        if (isTouched && threadEffectiveTs) {
          const seenAt = threadOverlayData.firstSeenAt.get(n.id);
          // Persons touched via factsheet promotion (no event yet) have no
          // firstSeenAt — surface them at 100% scrub only.
          const visible = seenAt
            ? seenAt <= threadEffectiveTs
            : threadScrubberValue >= 1;
          threadOverlay = visible ? 'highlighted' : 'dimmed';
        } else if (isTouched) {
          threadOverlay = 'highlighted';
        } else {
          threadOverlay = 'dimmed';
        }
      }
      return {
        ...n,
        ...personGeometry,
        hidden,
        // Deleting, dragging and exporting a selection must not reach people
        // nobody can see.
        selected: n.selected && !hidden,
        data: {
          ...n.data,
          coloringTone,
          coloringStyle: prefs.coloringStyle,
          surnameHighlight,
          threadOverlay,
          isHome: n.id === homePersonId,
        },
      };
    }),
    [
      homePersonId,
      nodes,
      personGeometry,
      coloringMap,
      cardColors,
      prefs.coloringStyle,
      shownIds,
      surnameHighlightSet,
      isSurnameHighlightActive,
      highlightStyle,
      threadOverlayData,
      threadEffectiveTs,
      threadScrubberValue,
    ],
  );

  // Group frames. Computed from the nodes as they are drawn, so they follow
  // the layout tween and every filter/collapse change, and never touch the
  // node state (positions, saved layouts). They go first in the array and
  // sit at a negative zIndex: under cards and lines.
  const frameStyleOptions = useMemo(() => groupFrameOptions(effectiveNodeStyle), [effectiveNodeStyle]);
  const groupsById = useMemo(() => new Map(groupsApi.groups.map((g) => [g.id, g])), [groupsApi.groups]);
  const visiblePersonIds = useMemo(
    () => new Set(decoratedNodes.filter((n) => n.type === 'person' && !n.hidden).map((n) => n.id)),
    [decoratedNodes],
  );
  // The lines to show: what the server sent plus links just drawn, without
  // those waiting to be deleted. Checked against `rawEdges` because `edges`
  // catches up a moment after new tree data arrives.
  const shownEdges = useMemo(() => {
    const onServer = new Set(rawEdges.map((e) => e.id));
    return edges.filter((e) => {
      if (!onServer.has(e.id) && !e.data?.optimistic) return false;
      if (!deletionState.has(e.id)) return true;
      const v = deletionState.get(e.id);
      return !(v === null || v === treeData);
    });
  }, [edges, rawEdges, deletionState, treeData]);

  // "Parents unknown" markers follow their siblings, so they are derived here
  // and never enter the node state that gets saved, filtered or selected.
  const unknownParents = useMemo(
    () => unknownParentsNodes(decoratedNodes, shownEdges, fanHub).map((n) => ({
      ...n,
      data: { ...n.data, editable: canAddParents },
    })),
    [decoratedNodes, shownEdges, fanHub, canAddParents],
  );
  const withFrames = useMemo(() => {
    if (!prefs.showGroupFrames) return decoratedNodes;
    // Among the unconfirmed, a group for being unconfirmed is a frame around
    // everything, which sets nobody apart.
    const framesAll = (g: { memberIds: string[] }) =>
      unlinkedOnly && g.memberIds.filter((id) => visiblePersonIds.has(id)).length >= visiblePersonIds.size * 0.9;
    const shown = groupsApi.groups.filter((g) => g.visible && g.memberIds.length > 0 && !framesAll(g));
    if (shown.length === 0) return decoratedNodes;
    const rects = decoratedNodes
      .filter((n) => n.type === 'person' && !n.hidden)
      .map((n) => ({
        id: n.id,
        x: n.position.x,
        y: n.position.y,
        width: n.width ?? n.measured?.width ?? n.initialWidth ?? 240,
        height: n.height ?? n.measured?.height ?? n.initialHeight ?? 70,
      }));
    const frames = computeGroupFrames(
      rects,
      shown.map((g) => ({ id: g.id, memberIds: g.memberIds })),
      frameStyleOptions,
    );
    if (frames.length === 0) return decoratedNodes;
    return [...frameNodes(frames, groupsById, groupsUi.openGroup), ...decoratedNodes];
  }, [decoratedNodes, groupsApi.groups, groupsById, prefs.showGroupFrames, frameStyleOptions, groupsUi.openGroup, unlinkedOnly, visiblePersonIds]);
  const flowNodes = useMemo(
    () => (unknownParents.length > 0 ? [...withFrames, ...unknownParents] : withFrames),
    [withFrames, unknownParents],
  );

  const handleZoomToGroup = useCallback(
    (g: { memberIds: string[] }) => {
      const ids = g.memberIds.filter((id) => visiblePersonIds.has(id));
      if (ids.length === 0) return;
      void fitView({ nodes: ids.map((id) => ({ id })), duration: 500, padding: 0.3 });
      if (isMobile) groupsUi.setPanelOpen(false);
    },
    [fitView, visiblePersonIds, isMobile, groupsUi],
  );
  const groupsEntryProps = {
    api: groupsApi,
    ui: groupsUi,
    showFrames: prefs.showGroupFrames,
    onShowFramesChange: prefs.setShowGroupFrames,
    onZoomToGroup: handleZoomToGroup,
    visiblePersonIds,
  };

  // Compute filtered edges (dimmed based on node dimmed status), inject the
  // user's edge-path preference into parent-child edges, hide edges that
  // touch a hidden endpoint, and append synthetic ghost edges for
  // pending proposals when the toggle is on.
  const filteredEdges = useMemo(() => {
    const dimmed = applyEdgeFilters(shownEdges, nodes);
    const isHidden = (id: string) => shownIds != null && !shownIds.has(id);
    const markerIds = new Set(unknownParents.map((n) => n.id));
    const styled: Edge[] = dimmed.map((edge) => {
      const base =
        edge.type === 'parentChild' || edge.type === 'sibling'
          ? { ...edge, data: { ...edge.data, pathStyle: prefs.edges } }
          : edge;
      if (edge.type === 'sibling') {
        // Fewer than two siblings in view: no marker, so no bar either.
        return { ...base, hidden: !markerIds.has(edge.source) || isHidden(edge.target) };
      }
      if (isHidden(edge.source) || isHidden(edge.target)) {
        return { ...base, hidden: true };
      }
      return base;
    });
    if (!prefs.showProposals || !proposedRelationships?.length) return styled;
    const nodeIds = new Set(nodes.map((n) => n.id));
    for (const p of proposedRelationships) {
      if (!nodeIds.has(p.person1Id) || !nodeIds.has(p.person2Id)) continue;
      const hidden =
        isHidden(p.person1Id) || isHidden(p.person2Id);
      styled.push({
        id: `proposed-${p.id}`,
        type: 'proposed',
        source: p.person1Id,
        target: p.person2Id,
        hidden,
        data: {
          relationshipType: p.relationshipType,
          sourceType: p.sourceType,
          confidence: p.confidence,
        },
      });
    }
    return styled;
  }, [shownEdges, nodes, unknownParents, prefs.edges, prefs.showProposals, proposedRelationships, shownIds]);
  // Families side by side on one row get their child lines at different
  // heights, so nobody's children seem to hang from the wrong parents.
  // The fan bends its lines along the rings instead.
  const busLanes = useBusLanes(fanHub ? NO_EDGES : filteredEdges);

  // One export instance for the toolbar menu, the phone menu and the
  // selection menu: while it runs, culling below is off (`exporting`).
  const treeExport = useTreeExport();
  const { exporting, exportPng, exportSvg, exportPdf } = treeExport;

  // ---------------------------------------------------------------------------
  // Right-click menu action handlers
  // ---------------------------------------------------------------------------

  // Focus on a specific person — select them in the detail panel, pan and
  // zoom the camera to the node, and (if wired) bubble up to the parent so
  // branch-coloring re-roots and `runtimeFocusId` updates. Mirrors the
  // pattern used by the "Switch to person" success-toast action in
  // PersonCreate/LinkDialog. Used by the context menu's "Focus on person"
  // item.
  const handleFocusOnPerson = useCallback(
    (personId: string) => {
      const person = treeData.persons.find((p) => p.id === personId);
      if (person) onSelectPerson(person);
      reactFlow.fitView({
        nodes: [{ id: personId }],
        duration: 500,
        padding: 0.5,
      });
      onFocusPerson?.(personId);
    },
    [treeData, onSelectPerson, reactFlow, onFocusPerson],
  );


  /** Jump from search, home, or the context menu: centre and remember. */
  const handleJumpTo = useCallback(
    (personId: string) => {
      handleFocusOnPerson(personId);
      recordVisit(personId);
    },
    [handleFocusOnPerson, recordVisit],
  );

  const handleTrailJump = useCallback(
    (personId: string) => {
      skipTrailRecordRef.current = personId;
      handleFocusOnPerson(personId);
    },
    [handleFocusOnPerson],
  );

  const handleGoHome = useCallback(() => {
    if (homePersonId) handleJumpTo(homePersonId);
  }, [homePersonId, handleJumpTo]);

  const generations = useMemo(
    () => (homePersonId ? computeGenerations(treeData, homePersonId) : null),
    [treeData, homePersonId],
  );

  // Single-person delete — runs after the AlertDialog confirm. Mirrors the
  // pre-rework behavior (DELETE /api/persons/{id}, invalidate detail cache,
  // refresh) but no longer calls window.confirm().
  const performDeletePerson = useCallback(
    async (personId: string) => {
      try {
        const res = await fetch(`/api/persons/${personId}`, {
          method: 'DELETE',
          headers: ownWriteHeaders(),
        });
        if (res.ok) {
          personDetailCache.invalidate(personId);
          toast.success('Person deleted');
          router.refresh();
        } else {
          toast.error(classifyApiError(res));
        }
      } catch {
        toast.error('Network error — check your connection');
      }
    },
    [router],
  );

  // Bulk delete — fires DELETE /api/persons/{id} for each selected id in
  // parallel. Toasts a single success/failure summary. Optimistic rollback
  // is intentionally not implemented (the page refresh after re-fetches the
  // canonical state).
  const performBulkDeletePersons = useCallback(
    async (personIds: string[]) => {
      const results = await Promise.allSettled(
        personIds.map((id) =>
          fetch(`/api/persons/${id}`, { method: 'DELETE', headers: ownWriteHeaders() }).then(async (r) => {
            if (!r.ok) throw new Error(`status ${r.status}`);
            personDetailCache.invalidate(id);
            return id;
          }),
        ),
      );
      const ok = results.filter((r) => r.status === 'fulfilled').length;
      const failed = results.length - ok;
      if (failed === 0) {
        toast.success(`${ok} ${ok === 1 ? 'person' : 'people'} deleted`);
      } else if (ok === 0) {
        toast.error(`Failed to delete ${failed} ${failed === 1 ? 'person' : 'people'}`);
      } else {
        toast.warning(`Deleted ${ok}; ${failed} failed`);
      }
      router.refresh();
    },
    [router],
  );

  const handleBulkExport = useCallback(
    (format: 'png' | 'svg' | 'pdf') => {
      const selectedIds = reactFlow
        .getNodes()
        .filter((n) => n.selected)
        .map((n) => n.id);
      const opts = { onlyIds: selectedIds };
      if (format === 'png') void exportPng(opts);
      else if (format === 'svg') void exportSvg(opts);
      else void exportPdf(opts);
    },
    [reactFlow, exportPng, exportSvg, exportPdf],
  );

  const { mark: setUnconfirmed } = useUnconfirmedActions();
  const [rulingOut, setRulingOut] = useState<RuleOutSubject | null>(null);

  const handleSetTopologyAnchorFromMenu = useCallback(
    (person: PersonListItem, mode: 'ancestors' | 'descendants') => {
      onSetTopologyAnchor?.(person, mode);
    },
    [onSetTopologyAnchor],
  );

  const handleAddPersonFromMenu = useCallback(() => {
    router.push('/persons/new');
  }, [router]);

  const handleToggleMinimapFromMenu = useCallback(() => {
    prefs.setShowMinimap(!prefs.showMinimap);
  }, [prefs]);

  // Camera commands
  // Phones open on the home person, at reading size, when one is set and no
  // other person was asked for in the URL — the "you are here" start the
  // big genealogy apps use, instead of the whole tree at thumbnail scale.
  const openedOnHomeRef = useRef(false);
  useEffect(() => {
    if (!isMobile || openedOnHomeRef.current || focusPersonId || !homePersonId) return;
    openedOnHomeRef.current = true;
    const timer = setTimeout(() => {
      const n = reactFlow.getNode(homePersonId);
      if (!n) return;
      const w = n.measured?.width ?? n.width ?? 0;
      const h = n.measured?.height ?? n.height ?? 0;
      reactFlow.setCenter(n.position.x + w / 2, n.position.y + h / 2, { zoom: 1, duration: 0 });
    }, 250);
    return () => clearTimeout(timer);
  }, [isMobile, focusPersonId, homePersonId, reactFlow]);

  const handleFitToScreen = useCallback(() => {
    reactFlow.fitView({ padding: 0.2, duration: 250 });
  }, [reactFlow]);

  // Hidden people stand below the tree, usually out of view. After switching
  // them on, zoom out to show them; after switching them off, only when that
  // leaves nothing in view.
  const refit = useRef(false);
  const showUnconfirmed = unconfirmed?.onChange;
  const unconfirmedToggle = unconfirmed && {
    ...unconfirmed,
    onChange: (shown: boolean) => {
      refit.current = true;
      showUnconfirmed?.(shown);
    },
  };
  const unconfirmedShown = unconfirmed?.shown;
  useEffect(() => {
    if (!refit.current) return;
    refit.current = false;
    const box = canvasBoxRef.current?.getBoundingClientRect();
    if (!unconfirmedShown && box) {
      const from = reactFlow.screenToFlowPosition({ x: box.left, y: box.top });
      const to = reactFlow.screenToFlowPosition({ x: box.right, y: box.bottom });
      const view = { ...from, width: to.x - from.x, height: to.y - from.y };
      if (reactFlow.getNodes().some((n) => n.type === 'person' && !n.hidden && reactFlow.isNodeIntersecting(n, view))) return;
    }
    handleFitToScreen();
  }, [unconfirmedShown, reactFlow, handleFitToScreen]);

  const handleCenterOnSelected = useCallback(() => {
    const selected = reactFlow.getNodes().find((n) => n.selected);
    if (!selected) return;
    // node.position is the top-left; add half-extent to land the node's center
    // at the viewport center.
    const w = selected.measured?.width ?? selected.width ?? 0;
    const h = selected.measured?.height ?? selected.height ?? 0;
    reactFlow.setCenter(
      selected.position.x + w / 2,
      selected.position.y + h / 2,
      { zoom: 1, duration: 250 },
    );
  }, [reactFlow]);

  const handleResetZoom = useCallback(() => {
    const { x, y } = reactFlow.getViewport();
    reactFlow.setViewport({ x, y, zoom: 1 }, { duration: 250 });
  }, [reactFlow]);

  // Keyboard shortcuts
  useEffect(() => {
    if (isMobile) return;
    const handler = (e: KeyboardEvent) => {
      // Existing shortcuts (unchanged behavior — fire even when typing).
      if (e.key === 'Escape') {
        // A dialog over the tree closed itself with this key; leave the person selected.
        if (e.defaultPrevented) return;
        onSelectPerson(null);
        setContextMenu(null);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setNodes((nds) =>
          nds.map((n) => {
            const hidden =
              shownIds != null &&
              n.type === 'person' &&
              !shownIds.has(n.id);
            return {
              ...n,
              selected: !n.data?.dimmed && !hidden,
            };
          }),
        );
        return;
      }

      // Guard new shortcuts only — don't intercept while typing in inputs.
      const target = e.target as HTMLElement | null;
      const inEditableField =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (inEditableField) return;

      // J — jump to a person; H — go to the home person.
      if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setJumpOpen(true);
        return;
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        handleGoHome();
        return;
      }

      // Delete / Backspace — route to the AlertDialog confirm flow so the
      // server-side DELETE actually fires. xyflow's built-in deleteKeyCode
      // is disabled (set to null on the ReactFlow JSX) because it only
      // strips nodes from local state — no API call, so they reappear on
      // the next router.refresh. This handler reads xyflow's selection
      // via reactFlow.getNodes() (always-fresh, no stale closure) and
      // opens the same dialog the right-click menu's Delete person item
      // uses. Edge keyboard-delete is intentionally not handled here —
      // edges are deleted via right-click only (low-frequency action).
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        const selectedPersons = reactFlow
          .getNodes()
          .filter((n) => n.selected && n.type === 'person');
        if (selectedPersons.length === 0) return;
        e.preventDefault();
        if (selectedPersons.length === 1) {
          const id = selectedPersons[0].id;
          const p = treeData.persons.find((x) => x.id === id);
          const personName = p
            ? `${p.givenName} ${p.surname}`.trim() || '(unnamed)'
            : 'this person';
          setDeleteDialog({ kind: 'single', personId: id, personName });
        } else {
          setDeleteDialog({
            kind: 'bulk',
            personIds: selectedPersons.map((n) => n.id),
          });
        }
        return;
      }

      const mod = e.metaKey || e.ctrlKey;

      // Mod+Alt+1 / Mod+Alt+2 — node style. Mod+1/Mod+2 conflict with
      // browser tab-switching (which most browsers claim before the page
      // can preventDefault), so we require Alt as a second modifier in
      // the Figma/Linear convention. Use `e.code === 'Digit1'` instead
      // of `e.key === '1'` because on macOS Option+1 reports `e.key === '¡'`.
      if (mod && !e.shiftKey && e.altKey && e.code === 'Digit1') {
        e.preventDefault();
        handleNodeStyleChange('wide');
        return;
      }
      if (mod && !e.shiftKey && e.altKey && e.code === 'Digit2') {
        e.preventDefault();
        handleNodeStyleChange('compact');
        return;
      }

      // Mod+M — toggle minimap
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        prefs.setShowMinimap(!prefs.showMinimap);
        return;
      }

      // Mod+G — toggle data quality
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        prefs.setShowDataQuality(!prefs.showDataQuality);
        return;
      }

      // Mod+Shift+L — auto layout
      if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        handleAutoLayout();
        return;
      }

      // F — fit to screen (no modifier)
      if (!mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        handleFitToScreen();
        return;
      }

      // C — center on selected
      if (!mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleCenterOnSelected();
        return;
      }

      // 0 — reset zoom
      if (!mod && !e.shiftKey && !e.altKey && e.key === '0') {
        e.preventDefault();
        handleResetZoom();
        return;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [
    setNodes,
    isMobile,
    onSelectPerson,
    setContextMenu,
    handleNodeStyleChange,
    prefs.showMinimap,
    prefs.setShowMinimap,
    prefs.showDataQuality,
    prefs.setShowDataQuality,
    handleAutoLayout,
    handleFitToScreen,
    handleCenterOnSelected,
    handleResetZoom,
    shownIds,
    reactFlow,
    treeData,
    setDeleteDialog,
    handleGoHome,
  ]);

  const hasSelection = reactFlow.getNodes().some((n) => n.selected);

  // Filter panel open/closed — local state, not persisted across sessions.
  // Lives here (rather than in TreeToolbar) so the panel can be mounted
  // inside the canvas viewport `<div className="flex-1 relative …">` while
  // the trigger remains in the toolbar.
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Cmd/Ctrl + \ toggles the panel. This is Figma's universal sidebar
  // shortcut and the closest thing to a de-facto standard for canvas-style
  // editors. Cmd+\ is unbound by Chrome/Firefox/Safari at the browser level
  // so we don't fight the platform. Listener stays mounted for the lifetime
  // of the canvas so the shortcut works regardless of panel state.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '\\' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setFiltersOpen((o) => !o);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Escape closes the panel. Listener attaches only while open so we don't
  // intercept keystrokes for unrelated callers (e.g. the canvas's own
  // delete-key handling). Pointer-events on the closed panel are blocked
  // by the `inert` attribute set inside TreeFiltersPanel.
  useEffect(() => {
    if (!filtersOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFiltersOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [filtersOpen]);

  // Topology anchor display name for the active-filter chip strip in the
  // canvas filter panel. Mirrors the lookup tree-layout does for the table
  // view; computed locally here so the panel doesn't need a prop bridge.
  const topologyReferenceName = useMemo(() => {
    const id = filters.topologyAnchor;
    if (!id) return null;
    const person = reachable.find((p) => p.id === id);
    return person ? `${person.givenName} ${person.surname}` : null;
  }, [filters.topologyAnchor, reachable]);

  // Year bounds for the canvas filter panel's born/died range sliders. The
  // canvas doesn't receive server-precomputed bounds (those are a table-mode
  // concern), so we derive a coarse range from the loaded persons. nulls
  // fall back to FALLBACK_BOUNDS inside the facet.
  const canvasYearBounds = useMemo(() => {
    let minYear: number | null = null;
    let maxYear: number | null = null;
    const consume = (date: string | null | undefined) => {
      if (!date) return;
      const m = date.match(/(\d{4})/);
      if (!m) return;
      const y = Number.parseInt(m[1], 10);
      minYear = minYear === null ? y : Math.min(minYear, y);
      maxYear = maxYear === null ? y : Math.max(maxYear, y);
    };
    for (const p of reachable) {
      consume(p.birthDate);
      consume(p.deathDate);
    }
    return { minYear, maxYear };
  }, [reachable]);

  // (Bridge effect removed — `showGaps` now reads directly from `prefs.showDataQuality`.)

  return (
    <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
      {isMobile ? mobileToolbarSlot?.({
        onAutoLayout: handleAutoLayout,
        onExportPng: exportPng,
        onExportSvg: exportSvg,
        onExportPdf: exportPdf,
        onOpenGroups: () => groupsUi.setPanelOpen(true),
        unconfirmed: unconfirmedToggle,
        search: (
          <TreeJumpSearch
            variant="mobile"
            persons={reachable}
            open={jumpOpen}
            onOpenChange={setJumpOpen}
            onJump={handleJumpTo}
            homePersonId={homePersonId}
            recentIds={[...nav.trail].reverse()}
          />
        ),
      }) : (<TreeToolbar
        onTogglePalette={onTogglePalette}
        paletteOpen={paletteOpen}
        view={view}
        onSetView={onSetView}
        onSetChart={onSetChart}
        chart={chart}
        modeSwitch={unlinkedOnly && onSetChart && <UnconfirmedViewSwitch chart={chart} onSetChart={onSetChart} />}
        persons={reachable}
        jumpOpen={jumpOpen}
        onJumpOpenChange={setJumpOpen}
        onJump={handleJumpTo}
        homePersonId={homePersonId}
        recentIds={[...nav.trail].reverse()}
        filtersOpen={filtersOpen}
        onFiltersOpenChange={setFiltersOpen}
        treeData={treeData}
        activeHighlightSurname={activeHighlightSurname}
        onHighlightSurnameChange={onHighlightSurnameChange ?? (() => {})}
        surnameHighlightStyle={highlightStyle}
        onSurnameHighlightStyleChange={onHighlightStyleChange ?? (() => {})}
        groupsEntry={<TreeGroupsEntry {...groupsEntryProps} />}
        unconfirmed={unconfirmedToggle}
        treeExport={treeExport}
        layouts={layouts}
        activeLayoutId={activeLayoutId}
        activeLayoutName={activeLayoutName}
        onLoadLayout={handleLoadLayout}
        onSaveAsNew={handleSaveAsNew}
        onUpdateLayout={handleUpdateLayout}
        onSetDefault={handleSetDefault}
        onDeleteLayout={handleDeleteLayout}
        onRenameLayout={handleRenameLayout}
        onAutoLayout={handleAutoLayout}
        onFanLayout={unlinkedOnly ? undefined : handleFanLayout}
        nodeStyle={nodeStyle}
        onNodeStyleChange={handleNodeStyleChange}
        showDates={prefs.showDates}
        onShowDatesChange={prefs.setShowDates}
        showPhotos={prefs.showPhotos}
        onShowPhotosChange={prefs.setShowPhotos}
        showLivingIndicator={prefs.showLivingIndicator}
        onShowLivingIndicatorChange={prefs.setShowLivingIndicator}
        showMinimap={prefs.showMinimap}
        onShowMinimapChange={prefs.setShowMinimap}
        showDataQuality={prefs.showDataQuality}
        onShowDataQualityChange={prefs.setShowDataQuality}
        showProposals={prefs.showProposals}
        onShowProposalsChange={prefs.setShowProposals}
        showCitations={prefs.showCitations}
        onShowCitationsChange={prefs.setShowCitations}
        coloring={prefs.coloring}
        onColoringChange={prefs.setColoring}
        coloringStyle={prefs.coloringStyle}
        onColoringStyleChange={prefs.setColoringStyle}
        edges={prefs.edges}
        onEdgesChange={prefs.setEdges}
        onFitToScreen={handleFitToScreen}
        onCenterOnSelected={handleCenterOnSelected}
        onResetZoom={handleResetZoom}
        hasSelection={hasSelection}
        threadScrubberVisible={!!threadOverlayData}
        threadScrubberValue={threadScrubberValue}
        onThreadScrubberChange={setThreadScrubberValue}
      />)}

      {/* `overscroll-contain` traps pan gestures inside the canvas so Android
          Chrome doesn't fire pull-to-refresh when the user drags downward at
          the top of the tree. `touch-none` would also work but it disables
          native scroll on the wrapper itself; React Flow handles its own
          touch interaction so we leave it browser-default. */}
      <div
        ref={canvasBoxRef}
        className="flex-1 relative overflow-hidden overscroll-contain [-webkit-touch-callout:none]"
        onPointerDownCapture={(e) => {
          // Shift does two things in React Flow: click adds to the selection,
          // drag draws a selection box. Without this, a click on a person that
          // slips by a pixel starts a box and clears the selection.
          if (e.shiftKey && (e.target as Element).closest('.react-flow__node')) e.stopPropagation();
        }}
      >
        <FanHubContext value={fanHub}>
        <BusLanesContext value={busLanes}>
        <PortraitsContext value={prefs.showPhotos ? portraits : NO_PORTRAITS}>
        <ReactFlow
          aria-label="Family tree"
          proOptions={{ hideAttribution: true }}
          nodes={flowNodes}
          edges={filteredEdges}
          onNodesChange={handleNodesChange}
          onEdgesChange={isMobile ? undefined : onEdgesChange}
          onNodeClick={onNodeClick}
          onNodeContextMenu={onNodeContextMenu}
          onEdgeContextMenu={onEdgeContextMenu}
          onPaneContextMenu={onPaneContextMenu}
          onPaneClick={onPaneClick}
          onSelectionChange={handleSelectionChange}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          isValidConnection={isMobile ? undefined : isValidConnection}
          onConnect={isMobile ? undefined : onConnect}
          // Dragging an edge end to change or delete a link is off: it saved
          // nothing on reconnect and deleted on a stray drag. Links are
          // removed from the right-click menu instead.
          edgesReconnectable={false}
          onDragOver={isMobile ? undefined : onDragOver}
          onDrop={isMobile ? undefined : onDrop}
          // Fit once React Flow's pan/zoom is ready. The `fitView` prop
          // doesn't work here: person nodes declare their size up front
          // (see personNodeGeometry), so React Flow tries the fit as soon
          // as it receives the nodes, before pan/zoom exists, and drops it.
          // Phones: never open so far out that names can't be read. A tree
          // wider than the screen is panned, as a map is.
          onInit={handleInit}
          // Off during an export: it copies the DOM, so culled cards would be
          // missing from the file.
          onlyRenderVisibleElements={!exporting}
          // A fan of a wide tree is much larger than its rows; let the view
          // zoom out far enough to show the whole fan.
          minZoom={fanHub ? 0.02 : 0.1}
          maxZoom={2}
          deleteKeyCode={null}
          selectionOnDrag={!isMobile}
          selectionMode={isMobile ? undefined : SelectionMode.Partial}
          multiSelectionKeyCode={isMobile ? null : "Shift"}
          nodesDraggable={!isMobile}
          nodesConnectable={!isMobile}
          zoomOnScroll={!isMobile}
          zoomOnDoubleClick={!isMobile}
          panOnDrag
          panOnScroll={isMobile}
          zoomOnPinch
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
          {!isMobile && showMinimap && (
            <MiniMap
              nodeComponent={(p) => (/^(group|unknown-parents)-/.test(p.id) ? null : <MiniMapNode {...p} />)}
              position="top-right"
              zoomable={!isMobile}
              pannable
              className="!bg-card/70 !backdrop-blur-sm !border !border-border/50 !rounded-md !shadow-sm"
              style={isMobile ? { width: 80, height: 50 } : { width: 120, height: 75 }}
            />
          )}
          <Controls
            // Phones: bottom-left, clear of the floating add button.
            position={isMobile ? 'bottom-left' : 'bottom-right'}
            showZoom
            showFitView
            showInteractive={!isMobile}
            className={cn(
              "!bg-card !border !shadow-sm !rounded-lg",
              // Mobile-only: keep the zoom/fit cluster clear of the detail
              // sheet. The sheet snaps are 0.35 (peek) / 0.6 (reading) / 0.85
              // (full); we offset by ~the snap fraction so the cluster
              // floats just above the sheet edge, and hide it entirely at
              // the deepest snap where the sheet IS the interaction. String
              // snaps and unknown values fall back to the peek offset.
              isMobile && controlsOffsetClass(detailSnap),
              // Thumb-sized buttons on phones (the library default is 26px).
              isMobile && '[&_button]:!size-11 [&_button_svg]:!max-h-4 [&_button_svg]:!max-w-4'
            )}
          >
            {/* Phones have no H shortcut and no trail bar: one tap back home. */}
            {isMobile && homePersonId && (
              <ControlButton onClick={handleGoHome} title={tMobile('goHome')} aria-label={tMobile('goHome')}>
                <HomeIcon aria-hidden />
              </ControlButton>
            )}
          </Controls>
          {!isMobile && generations && homePersonId && (
            <TreeGenerationRail
              nodes={decoratedNodes}
              generations={generations}
              homeName={personsById.get(homePersonId)?.givenName ?? ''}
            />
          )}
          {/* Phones lay the tree out themselves, so places on it differ. */}
          {!isMobile && <LiveMotion layoutId={activeLayoutId} canvas={canvasBoxRef} />}
        </ReactFlow>
        </PortraitsContext>
        </BusLanesContext>
        </FanHubContext>

        {note && !filtersOpen && (
          <p className="pointer-events-none absolute left-3 top-3 z-[5] max-w-md rounded-md border border-border bg-card/95 px-2 py-1 text-xs text-muted-foreground shadow-sm">
            {note}
          </p>
        )}
        {!isMobile && !filtersOpen && (
          <TreeTrail
            personsById={personsById}
            homePersonId={homePersonId}
            trail={nav.trail}
            onJump={handleTrailJump}
          />
        )}

        <TreeGroupsDialogs api={groupsApi} ui={groupsUi} persons={treeData.persons} />
        {isMobile && <TreeGroupsSheet {...groupsEntryProps} />}

        <TreeContextMenu
          trigger={contextMenu}
          groupMenu={groupsApi.canEdit ? {
            groups: groupsApi.groups,
            onAdd: async (group, personIds) => {
              try {
                const { marked } = await groupsApi.addMembers(group.id, personIds);
                // Marking them has its own message, with Undo; a second one would cover it.
                if (marked.length === 0) toast.success(tGroups('toasts.added', { name: group.name }));
              } catch { /* toasted by the mutation */ }
            },
            onRemove: async (group, personIds) => {
              try {
                await groupsApi.removeMembers(group.id, personIds);
                toast.success(tGroups('toasts.removed', { name: group.name }));
              } catch { /* toasted by the mutation */ }
            },
            onNew: (personIds) => groupsUi.openNew(personIds),
          } : undefined}
          colorMenu={canEditTree && activeLayoutId ? { colors: cardColors, onSet: handleSetCardColor } : undefined}
          persons={treeData.persons}
          onClose={() => setContextMenu(null)}
          onAddRelation={(kind, relation, target, familyId) => {
            setRelationDialog({ kind, relation, target, familyId });
          }}
          onDeleteRelationship={(edgeId) => {
            const edge = edges.find((e) => e.id === edgeId);
            if (edge) deleteRelationship(edge);
          }}
          onRequestDeletePerson={(personId) => {
            const p = treeData.persons.find((x) => x.id === personId);
            const personName = p
              ? `${p.givenName} ${p.surname}`.trim() || '(unnamed)'
              : 'this person';
            setDeleteDialog({ kind: 'single', personId, personName });
            setContextMenu(null);
          }}
          onRequestBulkDelete={(personIds) => {
            setDeleteDialog({ kind: 'bulk', personIds });
            setContextMenu(null);
          }}
          onFocusOnPerson={handleJumpTo}
          homePersonId={homePersonId}
          onSetHomePerson={setHomePerson}
          onSetUnconfirmed={(ids, value) => void setUnconfirmed(ids, value)}
          onRuleOut={(people) => setRulingOut(ruleOutSubject(people))}
          onSetTopologyAnchor={handleSetTopologyAnchorFromMenu}
          onFitView={handleFitToScreen}
          onResetZoom={handleResetZoom}
          onToggleMinimap={handleToggleMinimapFromMenu}
          onAddPerson={unlinkedOnly ? undefined : handleAddPersonFromMenu}
          onExportSelection={handleBulkExport}
          activeHighlightSurname={activeHighlightSurname}
          onHighlightSurnameChange={onHighlightSurnameChange}
          onShowThreadsTouching={researchOn ? (personId) => {
            setPersonThreadsModalId(personId);
            setContextMenu(null);
          } : undefined}
          onStartResearchThread={researchOn ? async (personId, personName) => {
            try {
              const created = await fetch('/api/research/threads', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  title: `${personName} — research`,
                  seedPersonId: personId,
                }),
              }).then(r => r.json());
              if (!created?.id) {
                const serverMessage = typeof created?.error === 'string' ? created.error : null;
                throw new Error(serverMessage ?? 'thread create failed');
              }
              await fetch('/api/research/threads/active', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ threadId: created.id }),
              });
              window.location.href = '/research';
            } catch (err) {
              console.error('Start research thread failed:', err);
            }
          } : undefined}
        />

        <PersonThreadsModal
          personId={personThreadsModalId}
          open={personThreadsModalId !== null}
          onOpenChange={(o) => { if (!o) setPersonThreadsModalId(null); }}
        />

        <RuleOutDialog subject={rulingOut} onClose={() => setRulingOut(null)} />
        <AlertDialog
          open={deleteDialog !== null}
          onOpenChange={(o) => {
            if (!o) setDeleteDialog(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {deleteDialog?.kind === 'bulk'
                  ? `Delete ${deleteDialog.personIds.length} people?`
                  : `Delete ${deleteDialog?.kind === 'single' ? deleteDialog.personName : 'person'}?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                This permanently removes the{' '}
                {deleteDialog?.kind === 'bulk' ? 'selected people' : 'person'}{' '}
                and any relationships connecting them. This cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  if (deleteDialog?.kind === 'single') {
                    void performDeletePerson(deleteDialog.personId);
                  } else if (deleteDialog?.kind === 'bulk') {
                    void performBulkDeletePersons(deleteDialog.personIds);
                  }
                  setDeleteDialog(null);
                }}
              >
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog
          open={partnerDeleteConfirm !== null}
          onOpenChange={(o) => { if (!o) setPartnerDeleteConfirm(null); }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{tPartnerDelete('title')}</AlertDialogTitle>
              <AlertDialogDescription>
                {tPartnerDelete('description', { count: partnerDeleteConfirm?.childCount ?? 0 })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{tPartnerDelete('cancel')}</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={confirmPartnerDelete}
              >
                {tPartnerDelete('confirm', { count: partnerDeleteConfirm?.childCount ?? 0 })}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {parentPrompt && (
          <ParentSiblingsDialog
            {...parentPrompt}
            onClose={() => setParentPrompt(null)}
            onConfirm={(siblingIds) => {
              const { parent, child, familyId } = parentPrompt;
              setParentPrompt(null);
              [child.id, ...siblingIds].forEach((id) => personDetailCache.invalidate(id));
              void linkPersons(parent.id, child.id, false, { familyId, siblingIds });
            }}
          />
        )}
        {relationDialog?.kind === 'create' && (
          <PersonCreateDialog
            open
            onOpenChange={(open) => { if (!open) setRelationDialog(null); }}
            personId={relationDialog.target.id}
            personName={relationDialog.target.name}
            personSex={relationDialog.target.sex}
            relationType={relationDialog.relation}
            familyId={relationDialog.familyId}
            onCreated={() => {
              personDetailCache.invalidate(relationDialog.target.id);
              router.refresh();
              setRelationDialog(null);
            }}
            successAction={
              onFocusPerson
                ? { label: 'Switch to person', onClick: (newId) => onFocusPerson(newId) }
                : undefined
            }
          />
        )}
        {relationDialog?.kind === 'link' && (
          <PersonLinkDialog
            open
            onOpenChange={(open) => { if (!open) setRelationDialog(null); }}
            personId={relationDialog.target.id}
            personName={relationDialog.target.name}
            personSex={relationDialog.target.sex}
            relationType={relationDialog.relation}
            familyId={relationDialog.familyId}
            onLinked={() => {
              personDetailCache.invalidate(relationDialog.target.id);
              router.refresh();
              setRelationDialog(null);
            }}
            successAction={
              onFocusPerson
                ? { label: 'Switch to person', onClick: (linkedId) => onFocusPerson(linkedId) }
                : undefined
            }
          />
        )}

        {/* Filter panel — left-docked overlay inside the canvas viewport.
            Slides in from the left edge via translateX, no backdrop, doesn't
            block canvas interaction (Figma layers-panel pattern). The
            ReactFlow Controls live at bottom-right so they never overlap. */}
        {!isMobile && (
          <TreeFiltersPanel
            open={filtersOpen}
            onOpenChange={setFiltersOpen}
            yearBounds={canvasYearBounds}
            topologyReferenceName={topologyReferenceName}
          />
        )}
      </div>
    </div>
  );
}

export function TreeCanvas(props: TreeCanvasProps) {
  return (
    <ReactFlowProvider>
      <TreeCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
