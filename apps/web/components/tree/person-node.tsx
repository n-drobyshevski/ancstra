import { isKnownLiving } from '@ancstra/shared/living';
import { memo, type CSSProperties } from 'react';
import { Handle, Position, useConnection, type Node, type NodeProps } from '@xyflow/react';
import { Home, Quote } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { formatGenealogicalDate } from '@ancstra/shared/date-display';
import { cn } from '@/lib/utils';
import { personDetailCache } from '@/lib/tree/person-detail-cache';
import { lifespanParts } from '@/lib/tree/lifespan';
import { PersonPortrait, usePortrait } from '@/components/photos/person-portrait';
import { CardVisitors } from './presence-marks';
import type { PersonNodeData } from './tree-utils';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

type PersonNodeType = Node<PersonNodeData, 'person'>;

/** Sex is shown as a thin stripe on the card's left edge, not a filled
 *  pink/blue avatar: it stays readable without dominating the card. */
const sexStripe = {
  M: 'var(--sex-male)',
  F: 'var(--sex-female)',
  U: 'var(--sex-unknown)',
} as const;

const GAP_FIELD_KEYS = ['name', 'birthDate', 'birthPlace', 'deathDate', 'source'] as const;
type GapFieldKey = (typeof GAP_FIELD_KEYS)[number];

function PersonNodeComponent({ id, data, selected }: NodeProps<PersonNodeType>) {
  const tNode = useTranslations('tree.node');
  const locale = useLocale();
  const tFields = useTranslations('tree.node.fields');
  // Surname highlight axis composes with the existing dim path used by
  // sex/living filter mismatches:
  //   - 'nonmatch'      → opacity 0.3, click-blocked (overlay/replace modes)
  //   - 'fadeNonmatch'  → grayscale + opacity 0.5, clicks preserved (fadeOut)
  //   - 'match'         → accent ring drawn below via tonedCardStyle
  const surnameHighlight = data.surnameHighlight;
  const dimmed = !!data.dimmed || surnameHighlight === 'nonmatch';
  const fadedOut = surnameHighlight === 'fadeNonmatch';
  // Active-thread overlay (research threads). Independent of surname
  // highlighting; both can stack. See tree-utils.ts:PersonNodeData for the
  // shape contract.
  const threadOverlay = data.threadOverlay;
  const stripe = sexStripe[data.sex] ?? sexStripe.U;
  const showGaps = !!data.showGaps;
  const missingSet = new Set(data.missingFields ?? []);
  const isLiving = data.isLiving;
  const knownLiving = isKnownLiving(data);
  const isCompact = data.nodeStyle === 'compact';
  const showDates = data.showDates ?? true;
  const showLivingIndicator = data.showLivingIndicator ?? true;
  const showCitations = !!data.showCitations;
  const sourcesCount = data.sourcesCount ?? 0;
  const renderCitationBadge = showCitations && sourcesCount > 0;
  const isHome = !!data.isHome;

  // Apply the active coloring tone. 'fill' overrides the card background;
  // 'border' tints the existing 1px border slot in place (no layout shift,
  // no conflict with Tailwind's ring-2 selection state which lives in
  // box-shadow).
  const baseTonedStyle: CSSProperties | undefined = data.coloringTone
    ? data.coloringStyle === 'border'
      ? { borderColor: data.coloringTone.border }
      : { backgroundColor: data.coloringTone.bg }
    : undefined;
  // Muted text, and the green of "living", are too faint on a filled card.
  const filled = !!data.coloringTone && data.coloringStyle !== 'border';
  const quiet = filled ? 'text-foreground/80' : 'text-muted-foreground';
  // Surname-match accent ring, stacked into box-shadow so it composes with
  // both the border tone and the selection ring.
  const tonedCardStyle: CSSProperties | undefined =
    surnameHighlight === 'match'
      ? {
          ...baseTonedStyle,
          boxShadow: '0 0 0 2px var(--tree-coloring-surname-border)',
        }
      : baseTonedStyle;

  // Drag-connection hint: while the user drags from another node's handle,
  // show only the handles on this node where a drop will succeed. Mirrors
  // isValidConnection in tree-canvas.tsx.
  const connection = useConnection();
  const dragInProgress = !!connection.inProgress;
  const isDragSource = dragInProgress && connection.fromNode?.id === id;
  const fromHandleId = connection.fromHandle?.id ?? null;
  const fromHandleType = connection.fromHandle?.type ?? null;

  function targetState(myHandleId: 'top' | 'bottom' | 'right' | 'left'):
    'valid' | 'invalid' | 'neutral' {
    if (!dragInProgress) return 'neutral';
    if (isDragSource) return 'invalid';
    // Spouse drag (right source) → only the left target is valid.
    if (fromHandleId === 'right' && fromHandleType === 'source') {
      return myHandleId === 'left' ? 'valid' : 'invalid';
    }
    // Parent-child drag (bottom source, no id) → only the top target is valid.
    if (fromHandleId === null && fromHandleType === 'source') {
      return myHandleId === 'top' ? 'valid' : 'invalid';
    }
    return 'invalid';
  }

  // Handles are hidden until the card is hovered (see .tree-handle in
  // globals.css) so a resting tree shows people and lines, not connectors.
  function handleClass(myHandleId: 'top' | 'bottom' | 'right' | 'left') {
    const state = targetState(myHandleId);
    return cn(
      'tree-handle !h-2 !w-2 !border !border-background !bg-muted-foreground/50',
      state === 'valid' && 'tree-handle-valid !h-2.5 !w-2.5 !bg-primary',
      state === 'invalid' && 'tree-handle-invalid',
    );
  }

  const birthFull = data.birthDate ? formatGenealogicalDate(data.birthDate, locale) : null;
  const deathFull = data.deathDate ? formatGenealogicalDate(data.deathDate, locale) : null;
  const life = lifespanParts(data.birthDate, data.deathDate, knownLiving);
  // Full dates live in the title so the card can show years only.
  const datesTitle = [
    birthFull && tNode('birthPrefix', { date: birthFull }),
    deathFull && tNode('deathPrefix', { date: deathFull }),
  ].filter(Boolean).join(' · ') || undefined;

  const fullName = `${data.givenName} ${data.surname}`.trim();
  // A compact card has no room for a photo beside the name.
  const hasPhoto = usePortrait(id) !== null && !isCompact;
  const longName = fullName.length > (hasPhoto ? 18 : 24);

  const livingMark = showLivingIndicator && knownLiving ? (
    <span className={cn('ml-1', !filled && 'text-completion-high')}>{tNode('livingShort')}</span>
  ) : null;

  const lifespan = (() => {
    switch (life.kind) {
      case 'range':
        return <>{life.birth}{' – '}{life.death}</>;
      case 'living':
        return <>{life.birth}{' –'}{livingMark}</>;
      case 'born':
        return <>{tNode('birthPrefix', { date: life.birth })}</>;
      case 'died':
        return <>{tNode('deathPrefix', { date: life.death })}</>;
      default:
        return livingMark
          ? <>{livingMark}</>
          : <span className="italic">{tNode('noDates')}</span>;
    }
  })();

  const handles = (
    <>
      <Handle type="target" position={Position.Top} className={handleClass('top')} />
      <Handle type="source" position={Position.Bottom} className={handleClass('bottom')} />
      <Handle type="source" position={Position.Right} id="right" className={handleClass('right')} />
      <Handle type="target" position={Position.Left} id="left" className={handleClass('left')} />
    </>
  );

  // Data quality: one segmented hairline along the bottom edge, one segment
  // per tracked field, with a single tooltip naming what is missing.
  const qualityBar = (() => {
    if (!showGaps) return null;
    const missing = GAP_FIELD_KEYS.filter(
      (k) => missingSet.has(k) && !(k === 'deathDate' && isLiving),
    );
    const label = missing.length === 0
      ? tNode('qualityComplete')
      : tNode('qualityMissing', { fields: missing.map((k) => tFields(k)).join(', ') });
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <div
            role="img"
            aria-label={label}
            className="absolute inset-x-0 bottom-0 flex h-[3px] gap-px pl-[3px]"
          >
            {GAP_FIELD_KEYS.map((key: GapFieldKey) => {
              const na = key === 'deathDate' && isLiving;
              const color = na
                ? 'var(--border)'
                : missingSet.has(key)
                  ? 'var(--completion-low)'
                  : 'var(--completion-high)';
              return <span key={key} className="flex-1" style={{ backgroundColor: color }} />;
            })}
          </div>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="text-xs">{label}</TooltipContent>
      </Tooltip>
    );
  })();

  // - dimmed (filter mismatch / surname non-match): hard fade + block clicks.
  // - fadedOut (fadeOut surname mode): grayscale + soft fade, clickable.
  // - threadOverlay 'dimmed' / 'highlighted': research-thread overlay.
  const cardBase = cn(
    'relative overflow-hidden rounded-md border border-border bg-card text-left transition-[box-shadow,opacity,border-color] duration-150',
    // Not yet shown to belong to the family.
    data.unconfirmed && 'border-[1.5px] border-dashed border-muted-foreground',
    'hover:border-foreground/25',
    selected && 'ring-2 ring-primary',
    dimmed && 'pointer-events-none opacity-30',
    fadedOut && 'opacity-50 grayscale',
    threadOverlay === 'dimmed' && 'opacity-40',
    threadOverlay === 'highlighted' && 'ring-2 ring-amber-400/70',
  );

  const sourcesLabel = tNode('sources', { count: sourcesCount });
  const citationBadge = renderCitationBadge ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          aria-label={sourcesLabel}
          className={cn(
            'absolute top-1.5 inline-flex items-center gap-0.5',
            quiet,
            hasPhoto ? 'right-[62px]' : 'right-1.5',
          )}
        >
          <Quote className="size-2.5" aria-hidden />
          {sourcesCount > 1 && (
            <span className="text-[10px] font-medium tabular-nums leading-none">{sourcesCount}</span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">{sourcesLabel}</TooltipContent>
    </Tooltip>
  ) : null;

  const homeMark = isHome ? (
    <Home
      role="img"
      aria-label={tNode('homePerson')}
      className="mr-1 inline size-3 -translate-y-px text-primary"
    />
  ) : null;

  const prefetchHandlers = {
    onPointerEnter: () => { void personDetailCache.prefetch(id); },
    onPointerDown:  () => { void personDetailCache.prefetch(id); },
    onFocus:        () => { void personDetailCache.prefetch(id); },
  };

  const stripeEl = (
    <span
      aria-hidden
      className="absolute inset-y-0 left-0 w-[3px]"
      style={{ backgroundColor: stripe }}
    />
  );

  // Surname set in small caps: the convention of printed pedigrees, and it
  // separates the family name from given names at a glance.
  const surnameEl = data.surname ? (
    <span className="font-medium tracking-wide [font-variant-caps:all-small-caps]">{data.surname}</span>
  ) : null;

  return (
    <TooltipProvider delayDuration={300}>
      {handles}
      <CardVisitors personId={id} />
      {isCompact ? (
        <div
          className={cn('h-[64px] w-[120px]', cardBase)}
          style={tonedCardStyle}
          tabIndex={-1}
          {...prefetchHandlers}
        >
          {stripeEl}
          {citationBadge}
          <div className="flex h-full flex-col items-center justify-center gap-px py-1.5 pl-[9px] pr-1.5 text-center" title={fullName}>
            <div className="w-full truncate text-xs font-semibold leading-tight text-foreground">
              {homeMark}{data.givenName}
            </div>
            <div className="w-full truncate text-[11px] leading-tight text-foreground/80">{surnameEl}</div>
            {showDates && (
              <div className={cn('mt-0.5 text-[10px] tabular-nums leading-tight', quiet)} title={datesTitle}>
                {/* An open range already says "living"; the word doesn't fit. */}
                {life.kind === 'living' ? <>{life.birth}{' –'}</> : lifespan}
              </div>
            )}
          </div>
          {qualityBar}
        </div>
      ) : (
        <div
          className={cn('h-[70px] w-[240px]', cardBase)}
          style={tonedCardStyle}
          tabIndex={-1}
          {...prefetchHandlers}
        >
          {stripeEl}
          {citationBadge}
          {hasPhoto && <PersonPortrait personId={id} className="absolute inset-y-0 right-0 h-full w-14 rounded-none" />}
          <div
            className={cn(
              'flex h-full flex-col justify-center pl-[13px]',
              longName ? 'py-1' : 'gap-0.5 py-2',
              !hasPhoto ? 'pr-6' : renderCitationBadge ? 'pr-20' : 'pr-[62px]',
            )}
          >
            {/* The node height is fixed by the layout (NODE_HEIGHT in tree-utils).
                Long names wrap to two lines one size smaller, and the lines
                move closer together so dates and place still fit inside it. */}
            <div
              title={fullName}
              className={cn(
                'line-clamp-2 break-words leading-tight text-foreground',
                longName ? 'text-xs' : 'text-[13px]',
              )}
            >
              {homeMark}
              <span className="font-semibold">{data.givenName}</span>{' '}
              {surnameEl}
            </div>
            {showDates && (
              <div className={cn('text-[11px] tabular-nums leading-tight', quiet)} title={datesTitle}>
                {lifespan}
              </div>
            )}
            {data.birthPlace && (
              <div className={cn('truncate text-[11px] leading-tight', filled ? quiet : 'text-muted-foreground/80')} title={data.birthPlace}>
                {data.birthPlace}
              </div>
            )}
          </div>
          {qualityBar}
        </div>
      )}
    </TooltipProvider>
  );
}

export const PersonNode = memo(PersonNodeComponent);
