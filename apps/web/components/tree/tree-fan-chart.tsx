'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Link2, Minus, Plus, UserPlus } from 'lucide-react';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FanRingsSkeleton } from '@/components/skeletons/tree-fan-skeleton';
import { PersonCreateDialog } from '@/components/person-create-dialog';
import { PersonLinkDialog } from '@/components/person-link-dialog';
import { personDetailCache } from '@/lib/tree/person-detail-cache';
import type { PersonListItem, TreeData } from '@ancstra/shared';
import { buildFan, slotAngles, type FanSlot } from '@/lib/tree/fan';
import { yearLabel } from '@/lib/tree/lifespan';
import { cn } from '@/lib/utils';

/**
 * Circular ancestor chart: the chosen person in the middle,
 * parents in the first ring (father's side left, mother's right), each ring
 * out one generation further back. A full circle rather than a half fan, so
 * a portrait screen is filled instead of half empty.
 *
 * Tap a segment to open that person in the detail sheet; press and hold to
 * make them the centre (the gesture the FamilySearch app uses). Empty
 * segments show where the tree stops. For people who can add relatives they
 * carry a +, and tapping one adds that parent: link someone already in the
 * tree, or add a new person. Viewers get the child's details instead.
 *
 * On desktop (`desktop`) the detail panel sits beside the chart rather than
 * over it, so the chart keeps its full height; a double-click recentres,
 * and the add-parent chooser is a dialog instead of a bottom sheet.
 */

const MIN_GENERATIONS = 2;
const MAX_GENERATIONS = 6;
const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE = 8;
/** The detail sheet's first snap point (see mobile-detail-sheet). */
const SHEET_PEEK = 0.35;

interface TreeFanChartProps {
  treeData: TreeData;
  rootId: string;
  onRootChange: (personId: string) => void;
  selectedId: string | null;
  onSelect: (personId: string) => void;
  canEdit: boolean;
  /** Desktop layout: see the component comment. */
  desktop?: boolean;
}

const rad = (deg: number) => (deg * Math.PI) / 180;
/** Point at `r` from the centre, `deg` clockwise from 12 o'clock. */
const pt = (r: number, deg: number) => [r * Math.sin(rad(deg)), -r * Math.cos(rad(deg))] as const;

function wedgePath(r1: number, r2: number, a1: number, a2: number): string {
  const large = a2 - a1 > 180 ? 1 : 0;
  const [x1, y1] = pt(r2, a1);
  const [x2, y2] = pt(r2, a2);
  const [x3, y3] = pt(r1, a2);
  const [x4, y4] = pt(r1, a1);
  const f = (n: number) => n.toFixed(2);
  return `M${f(x1)} ${f(y1)} A${r2} ${r2} 0 ${large} 1 ${f(x2)} ${f(y2)} L${f(x3)} ${f(y3)} A${r1} ${r1} 0 ${large} 0 ${f(x4)} ${f(y4)} Z`;
}

const sexVar = (sex: 'M' | 'F' | 'U' | undefined) =>
  `var(--sex-${sex === 'M' ? 'male' : sex === 'F' ? 'female' : 'unknown'})`;

const fullName = (p: PersonListItem) => [p.givenName, p.surname].map((x) => x?.trim()).filter(Boolean).join(' ');

function truncate(s: string, max: number) {
  return s.length > max ? `${s.slice(0, Math.max(1, max - 1))}…` : s;
}

export function TreeFanChart({ treeData, rootId, onRootChange, selectedId, onSelect, canEdit, desktop = false }: TreeFanChartProps) {
  const t = useTranslations('tree.fan');
  const tUnconfirmed = useTranslations('tree.unconfirmed');
  const router = useRouter();
  // An empty slot that was tapped: which child is missing which parent. The
  // chooser asks how to fill it, then the matching dialog opens.
  const [adding, setAdding] = useState<{ childId: string; role: 'father' | 'mother' } | null>(null);
  const [dialog, setDialog] = useState<{ kind: 'link' | 'create'; childId: string; role: 'father' | 'mother' } | null>(null);
  const [generations, setGenerations] = useState(4);
  const [history, setHistory] = useState<string[]>([]);
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0, top: 0 });

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setBox({ width: r.width, height: r.height, top: r.top });
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // While the detail sheet is up (at its peek height, 35% of the screen),
  // fit the chart into what is still visible above it.
  // Desktop has no sheet: the detail panel takes width, not height.
  const sheetOpen = !desktop && selectedId !== null;
  const availHeight = sheetOpen && typeof window !== 'undefined'
    ? Math.max(160, Math.min(box.height, window.innerHeight * (1 - SHEET_PEEK) - box.top - 8))
    : box.height;
  const size = Math.floor(Math.min(box.width, availHeight));

  const byId = useMemo(() => new Map(treeData.persons.map((p) => [p.id, p])), [treeData.persons]);
  // Draw only as many rings as there are ancestors, plus one ring of empty
  // "add" slots; a shallow tree then fills the screen instead of sitting
  // small in the middle of rings that are almost all empty.
  const { slots, rings } = useMemo(() => {
    const all = buildFan(treeData, rootId, generations);
    const deepest = all.reduce((m, s) => (s.personId ? Math.max(m, s.generation) : m), 0);
    const rings = Math.max(1, Math.min(generations, deepest + 1));
    return { slots: all.filter((s) => s.generation <= rings), rings };
  }, [treeData, rootId, generations]);
  const root = byId.get(rootId);

  const recentre = useCallback((id: string) => {
    if (id === rootId) return;
    setHistory((h) => [...h, rootId]);
    onRootChange(id);
  }, [rootId, onRootChange]);

  const goBack = () => {
    setHistory((h) => {
      const prev = h[h.length - 1];
      if (prev) onRootChange(prev);
      return h.slice(0, -1);
    });
  };

  // Press-and-hold to recentre. Pointer events, not `contextmenu`: iOS
  // Safari never fires contextmenu from a long press.
  const press = useRef<{ id: string; x: number; y: number; timer: number; fired: boolean } | null>(null);
  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  const onPointerDown = (id: string) => (e: React.PointerEvent) => {
    cancelPress();
    const entry = { id, x: e.clientX, y: e.clientY, fired: false, timer: 0 };
    entry.timer = window.setTimeout(() => {
      entry.fired = true;
      navigator.vibrate?.(10);
      recentre(id);
    }, LONG_PRESS_MS);
    press.current = entry;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_TOLERANCE) cancelPress();
  };
  const onClickSlot = (slot: { personId: string | null; childId: string }) => () => {
    // A completed long press already acted; swallow the click that follows.
    if (press.current?.fired) { press.current = null; return; }
    cancelPress();
    onSelect(slot.personId ?? slot.childId);
  };
  // The + in an empty slot adds that parent. Without edit rights there is no
  // +, and the slot opens the child, as before.
  const onClickEmpty = (slot: FanSlot) => () => {
    if (!canEdit) { onSelect(slot.childId); return; }
    setAdding({ childId: slot.childId, role: slot.role === 'father' ? 'father' : 'mother' });
  };
  const addingChild = adding ? byId.get(adding.childId) : undefined;
  const addingName = addingChild ? fullName(addingChild) : '';
  const afterAdd = () => {
    if (dialog) personDetailCache.invalidate(dialog.childId);
    setDialog(null);
    router.refresh();
  };

  const R = size / 2 - 4;
  const r0 = Math.max(36, R * 0.24);
  const ring = (R - r0) / rings;

  const label = (slot: FanSlot) => {
    const child = byId.get(slot.childId);
    const childName = child ? fullName(child) : '';
    if (!slot.personId) {
      return slot.role === 'father' ? t('missingFather', { name: childName }) : t('missingMother', { name: childName });
    }
    const p = byId.get(slot.personId);
    const name = p ? fullName(p) : '';
    return slot.role === 'father' ? t('fatherOf', { name, child: childName }) : t('motherOf', { name, child: childName });
  };

  const addLabel = (slot: FanSlot) => {
    const child = byId.get(slot.childId);
    const name = child ? fullName(child) : '';
    return slot.role === 'father' ? t('addFather', { name }) : t('addMother', { name });
  };

  const renderText = (slot: FanSlot, p: PersonListItem, r1: number, r2: number, a1: number, a2: number) => {
    const mid = (a1 + a2) / 2;
    const rm = (r1 + r2) / 2;
    const arc = rad(a2 - a1) * rm;
    const born = yearLabel(p.birthDate);
    const died = yearLabel(p.deathDate);
    const years = born || died ? `${born ?? ''}–${died ?? ''}` : '';
    // Wide segments (inner rings): text runs along the ring, flipped on the
    // lower half so it never reads upside down.
    if (arc >= 70 && ring >= 30) {
      const flip = Math.abs(mid) > 90;
      const maxChars = Math.floor(arc / 6.2);
      const lines = [truncate(p.givenName.trim(), maxChars), truncate(p.surname.trim(), maxChars + 2)];
      if (ring >= 44 && years) lines.push(years);
      const lh = 11;
      const y0 = -((lines.length - 1) * lh) / 2;
      return (
        <g transform={`rotate(${flip ? mid + 180 : mid}) translate(0 ${flip ? rm : -rm})`} aria-hidden>
          {lines.map((line, i) => (
            <text
              key={i}
              y={(flip ? y0 : y0) + i * lh}
              dy="0.35em"
              textAnchor="middle"
              className={cn(
                'fill-foreground',
                i === 0 ? 'text-[11px] font-semibold' : i === 1 ? 'fill-foreground/75 text-[9.5px] uppercase tracking-wide' : 'fill-muted-foreground text-[9.5px] tabular-nums',
              )}
            >
              {line}
            </text>
          ))}
        </g>
      );
    }
    // Narrow segments (outer rings): one line along the radius. The left
    // half is turned round so text still reads left-to-right.
    if (arc < 9) return null;
    const left = mid < 0;
    const maxChars = Math.floor((r2 - r1 - 8) / 5.6);
    return (
      <text
        transform={`rotate(${left ? mid + 90 : mid - 90}) translate(${left ? -rm : rm} 0)`}
        textAnchor="middle"
        dy="0.35em"
        className="fill-foreground text-[9.5px] font-medium"
        aria-hidden
      >
        {truncate(p.givenName, Math.max(2, maxChars))}
      </text>
    );
  };

  const chooserButtons = adding && (
    <div className="grid gap-2">
      <button
        type="button"
        onClick={() => { setDialog({ kind: 'link', ...adding }); setAdding(null); }}
        className={cn('inline-flex items-center gap-3 rounded-md border px-4 text-sm font-medium hover:bg-accent active:bg-muted', desktop ? 'h-10' : 'h-12')}
      >
        <Link2 className="size-4 text-muted-foreground" aria-hidden />
        {t('linkExisting')}
      </button>
      <button
        type="button"
        onClick={() => { setDialog({ kind: 'create', ...adding }); setAdding(null); }}
        className={cn('inline-flex items-center gap-3 rounded-md border px-4 text-sm font-medium hover:bg-accent active:bg-muted', desktop ? 'h-10' : 'h-12')}
      >
        <UserPlus className="size-4 text-muted-foreground" aria-hidden />
        {t('addNew')}
      </button>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 px-3">
        {history.length > 0 && (
          <button
            type="button"
            onClick={goBack}
            className={cn('inline-flex items-center justify-center rounded-md hover:bg-accent', desktop ? 'size-8' : 'size-10')}
            aria-label={t('back')}
          >
            <ArrowLeft className="size-4" aria-hidden />
          </button>
        )}
        <p className="min-w-0 flex-1 truncate text-sm">
          {t('ancestorsOf')}{' '}
          <span className="font-semibold">{root ? fullName(root) : ''}</span>
        </p>
        <div className="flex items-center rounded-md border" role="group" aria-label={t('generations')}>
          <button
            type="button"
            onClick={() => setGenerations(Math.max(MIN_GENERATIONS, rings - 1))}
            disabled={rings <= MIN_GENERATIONS}
            className={cn('inline-flex items-center justify-center disabled:opacity-40 enabled:hover:bg-accent', desktop ? 'size-8' : 'size-10')}
            aria-label={t('fewer')}
          >
            <Minus className="size-4" aria-hidden />
          </button>
          <span className="w-6 text-center text-sm tabular-nums" aria-live="polite">{rings}</span>
          <button
            type="button"
            onClick={() => setGenerations(Math.min(MAX_GENERATIONS, rings + 1))}
            // Off when the next ring would be empty: nobody further back is recorded.
            disabled={rings >= MAX_GENERATIONS || rings < generations}
            className={cn('inline-flex items-center justify-center disabled:opacity-40 enabled:hover:bg-accent', desktop ? 'size-8' : 'size-10')}
            aria-label={t('more')}
          >
            <Plus className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      <div ref={boxRef} className="relative min-h-0 flex-1 touch-manipulation select-none [-webkit-touch-callout:none]">
        {size <= 0 && <FanRingsSkeleton className="absolute inset-0 p-1" />}
        {size > 0 && root && (
          <svg
            width={size}
            height={size}
            viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`}
            className="absolute left-1/2 -translate-x-1/2 transition-[width,height,top] duration-200 motion-reduce:transition-none"
            style={{ top: Math.max(0, (availHeight - size) / 2) }}
            role="group"
            aria-label={t('chartLabel', { name: fullName(root) })}
            onPointerMove={onPointerMove}
            onPointerUp={() => { if (!press.current?.fired) cancelPress(); }}
            onPointerCancel={cancelPress}
            onPointerLeave={cancelPress}
          >
            {slots.map((slot) => {
              const { start, end } = slotAngles(slot.generation, slot.index);
              const r1 = r0 + (slot.generation - 1) * ring;
              const r2 = r1 + ring;
              const p = slot.personId ? byId.get(slot.personId) : undefined;
              const selected = !!slot.personId && slot.personId === selectedId;
              const key = `${slot.generation}-${slot.index}`;
              if (!p) {
                const [cx, cy] = pt((r1 + r2) / 2, (start + end) / 2);
                const room = rad(end - start) * ((r1 + r2) / 2);
                return (
                  <g
                    key={key}
                    role="button"
                    tabIndex={0}
                    aria-label={canEdit ? addLabel(slot) : label(slot)}
                    onClick={onClickEmpty(slot)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClickEmpty(slot)(); } }}
                    className="cursor-pointer outline-none [&:focus-visible>path]:stroke-primary [@media(hover:hover)]:[&:hover>path]:fill-muted/60"
                  >
                    <path
                      d={wedgePath(r1 + 1, r2 - 1, start + 0.4, end - 0.4)}
                      className="fill-transparent stroke-border"
                      strokeWidth={1}
                      strokeDasharray="3 3"
                    />
                    {canEdit && room >= 16 && ring >= 16 && (
                      <text x={cx} y={cy} dy="0.35em" textAnchor="middle" className="fill-muted-foreground text-[12px]" aria-hidden>+</text>
                    )}
                  </g>
                );
              }
              return (
                <g
                  key={key}
                  role="button"
                  tabIndex={0}
                  aria-label={p.unconfirmed ? `${label(slot)}. ${tUnconfirmed('badge')}` : label(slot)}
                  aria-pressed={selected}
                  onPointerDown={onPointerDown(p.id)}
                  onClick={onClickSlot(slot)}
                  onDoubleClick={() => { cancelPress(); recentre(p.id); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(p.id); } }}
                  onContextMenu={(e) => e.preventDefault()}
                  className={cn(
                    'cursor-pointer outline-none [&:focus-visible>path:first-child]:stroke-primary',
                    !selected && '[@media(hover:hover)]:[&:hover>path:first-child]:fill-accent',
                  )}
                >
                  <path
                    d={wedgePath(r1 + 0.5, r2 - 0.5, start + 0.25, end - 0.25)}
                    className={cn(
                      selected ? 'fill-primary/15 stroke-primary' : 'fill-card',
                      !selected && (p.unconfirmed ? 'stroke-muted-foreground' : 'stroke-border'),
                    )}
                    strokeWidth={selected ? 2 : p.unconfirmed ? 1.5 : 1}
                    strokeDasharray={p.unconfirmed ? '4 3' : undefined}
                  />
                  {/* Sex mark: a thin band on the inner edge, as the stripe on tree cards. */}
                  <path d={wedgePath(r1 + 0.5, r1 + 3.5, start + 0.25, end - 0.25)} style={{ fill: sexVar(p.sex) }} aria-hidden />
                  {renderText(slot, p, r1, r2, start, end)}
                </g>
              );
            })}

            <g
              role="button"
              tabIndex={0}
              aria-label={fullName(root)}
              aria-pressed={selectedId === root.id}
              onClick={() => onSelect(root.id)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(root.id); } }}
              className="cursor-pointer outline-none"
            >
              <circle r={r0 - 2} className={cn(selectedId === root.id ? 'fill-primary/15' : 'fill-card', 'stroke-primary')} strokeWidth={1.5} />
              <text y={-7} textAnchor="middle" className="fill-foreground text-[12px] font-semibold" aria-hidden>
                {truncate(root.givenName, Math.floor((r0 * 2 - 10) / 7))}
              </text>
              <text y={8} textAnchor="middle" className="fill-foreground/75 text-[9.5px] uppercase tracking-wide" aria-hidden>
                {truncate(root.surname, Math.floor((r0 * 2 - 10) / 6))}
              </text>
              {yearLabel(root.birthDate) && (
                <text y={21} textAnchor="middle" className="fill-muted-foreground text-[9.5px] tabular-nums" aria-hidden>
                  {yearLabel(root.birthDate)}–{yearLabel(root.deathDate) ?? ''}
                </text>
              )}
            </g>
          </svg>
        )}
      </div>
      <p className="shrink-0 px-3 pb-3 text-center text-xs text-muted-foreground">{t(desktop ? 'hintDesktop' : 'hint')}</p>

      {desktop ? (
        <Dialog open={adding !== null} onOpenChange={(open) => { if (!open) setAdding(null); }}>
          <DialogContent className="sm:max-w-sm">
            {adding && (
              <>
                <DialogHeader>
                  <DialogTitle>{t('addTitle', { role: adding.role, name: addingName })}</DialogTitle>
                  <DialogDescription>{t('addDescription')}</DialogDescription>
                </DialogHeader>
                {chooserButtons}
              </>
            )}
          </DialogContent>
        </Dialog>
      ) : (
        <Drawer open={adding !== null} onOpenChange={(open) => { if (!open) setAdding(null); }}>
          <DrawerContent>
            {adding && (
              <>
                <DrawerHeader className="text-left">
                  <DrawerTitle>{t('addTitle', { role: adding.role, name: addingName })}</DrawerTitle>
                  <DrawerDescription>{t('addDescription')}</DrawerDescription>
                </DrawerHeader>
                <div className="px-4 pb-6">{chooserButtons}</div>
              </>
            )}
          </DrawerContent>
        </Drawer>
      )}

      {dialog && (() => {
        const child = byId.get(dialog.childId);
        if (!child) return null;
        const common = {
          open: true,
          onOpenChange: (open: boolean) => { if (!open) setDialog(null); },
          personId: child.id,
          personName: fullName(child),
          personSex: child.sex,
          relationType: dialog.role,
        };
        return dialog.kind === 'link'
          ? <PersonLinkDialog {...common} onLinked={afterAdd} />
          : <PersonCreateDialog {...common} onCreated={afterAdd} />;
      })()}
    </div>
  );
}
