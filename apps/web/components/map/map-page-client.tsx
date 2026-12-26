'use client';

import dynamic from 'next/dynamic';
import { useCallback, useMemo, useState } from 'react';
import { MapPin } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { parseAsArrayOf, parseAsBoolean, parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { useHasPermission } from '@/lib/auth/use-has-permission';
import type { TreeGroupColor } from '@ancstra/db/vocab';
import { useClientHydratedState } from '@/hooks/use-client-hydrated-state';
import type { Corner, MapArea } from '@/lib/map/areas';
import {
  COLOR_CHOICES, colorModeOf, readRememberedColor, rememberColor, type ColorChoice, type RememberedColor,
} from '@/lib/map/color-choice';
import { MAP_THEME_CLASS } from '@/lib/map/basemap';
import { buildColoring, partShares, partsOf } from '@/lib/map/coloring';
import type { PlaceCandidate } from '@/lib/map/geonames';
import { histogram } from '@/lib/map/histogram';
import type { MapPlace, PlaceLocation } from '@/lib/map/map-data';
import { buildPath, buildPins, EVENT_GROUPS, eventGroup, eventYear, filterEvents, nearbySpots, spotId, yearBounds, type EventGroup, type Pin } from '@/lib/map/pins';
import { splitPlaceText } from '@/lib/map/place-text';
import { readHomePerson } from '@/lib/tree/view-prefs-storage';
import { trpc } from '@/lib/trpc/client';
import { cn } from '@/lib/utils';
import { AreaForm, AreaPanel, OutlineBar } from './area-panels';
import { MapFilters, MapLegend, PathBar } from './map-filters';
import { MapSkeleton } from './map-skeleton';
import { PathPanel } from './path-panel';
import { PinPanel } from './pin-panel';
import { PlaceList } from './place-list';
import { PlacingBar } from './placing-bar';
import { SpellingsDialog } from './spellings-dialog';
import { TimeStrip } from './time-strip';
import type { CandidatePin } from './map-canvas';

// MapLibre is about 1 MB and draws with WebGL, so it loads in the browser only.
const MapCanvas = dynamic(() => import('./map-canvas'), {
  ssr: false,
  loading: () => <div className={cn(MAP_THEME_CLASS, 'absolute inset-0 bg-muted')} />,
});

const parsers = {
  /** Whose path is shown. */
  person: parseAsString,
  events: parseAsArrayOf(parseAsStringLiteral(EVENT_GROUPS)).withDefault([]),
  from: parseAsInteger,
  to: parseAsInteger,
  /** Empty: the last choice in this browser, or the default. */
  color: parseAsStringLiteral(COLOR_CHOICES),
  /** Whose four lines the branch colors are; when empty the last one chosen, or the home person of the tree. */
  root: parseAsString,
  /** Colors that stay, empty for all. */
  only: parseAsArrayOf(parseAsString).withDefault([]),
  /** Only events of people not yet shown to belong to the family. */
  unconfirmed: parseAsBoolean.withDefault(false),
};

/** A place whose name fits several spots, open in the list and drawn as numbers. */
export interface OpenChoice {
  place: MapPlace;
  candidates: PlaceCandidate[];
}

/** An area while it is drawn or changed. */
interface Draft {
  id: string | null;
  name: string;
  color: TreeGroupColor;
  corners: Corner[];
  place: { key: string; text: string } | null;
  closed: boolean;
}

const NO_CANDIDATES: CandidatePin[] = [];
const NO_GROUPS: never[] = [];
const NOTHING_REMEMBERED: RememberedColor = { choice: null, root: null };
const AREA_COLORS = ['moss', 'plum', 'sky', 'amber', 'teal', 'rose'] as const satisfies readonly TreeGroupColor[];

export function MapPageClient() {
  const t = useTranslations('map');
  const canEdit = useHasPermission('event:edit');
  const utils = trpc.useUtils();
  const query = trpc.map.data.useQuery(undefined, { staleTime: 60_000, refetchOnMount: 'always' });
  const data = query.data;

  const [filters, setFilters] = useQueryStates(parsers, { history: 'replace' });
  /** While a handle of the time strip is held; the address follows when it is let go. */
  const [dragged, setDragged] = useState<{ from: number | null; to: number | null } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedAreaId, setSelectedAreaId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [placing, setPlacing] = useState<MapPlace | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [corner, setCorner] = useState<number | null>(null);
  const [choice, setChoice] = useState<OpenChoice | null>(null);
  const [homePerson] = useClientHydratedState<string | null>(null, readHomePerson);
  const [remembered, setRemembered] = useClientHydratedState<RememberedColor>(NOTHING_REMEMBERED, readRememberedColor);
  const [pickingRoot, setPickingRoot] = useState(false);

  const refresh = useCallback(() => utils.map.data.invalidate(), [utils]);
  const onError = () => toast.error(t('panel.saveFailed'));
  const setPin = trpc.map.setPin.useMutation({ onSuccess: refresh, onError });
  const removePin = trpc.map.removePin.useMutation({ onSuccess: refresh, onError });
  const saveArea = trpc.map.saveArea.useMutation({ onSuccess: refresh, onError });
  const removeArea = trpc.map.removeArea.useMutation({ onSuccess: refresh, onError });
  const setSpellings = trpc.map.setSpellings.useMutation({ onSuccess: refresh, onError });

  const { events: groups, person: personId, root, unconfirmed: onlyUnconfirmed } = filters;
  const { from, to } = dragged ?? filters;

  /** Events that can be drawn. */
  const placed = useMemo(() => {
    if (!data) return [];
    const located = new Set(data.places.filter((p) => p.location).map((p) => p.key));
    return data.events.filter((e) => located.has(e.placeKey));
  }, [data]);
  const knows = (id: string | null) => id !== null && data !== undefined && (id in data.people || id in data.parents);
  const rootId = [root, remembered.root, homePerson].find(knows) ?? null;
  const colorMode = colorModeOf(filters.color, remembered.choice, rootId !== null);
  const treeGroups = trpc.treeGroups.list.useQuery(undefined, { enabled: colorMode === 'group', staleTime: 60_000 }).data ?? NO_GROUPS;
  const coloring = useMemo(
    () => (data && colorMode ? buildColoring(colorMode, { ...data, events: placed }, { rootId, groups: treeGroups }) : null),
    [data, placed, colorMode, rootId, treeGroups],
  );
  // An old link can name a color that is gone, such as a deleted group.
  const only = useMemo(
    () => (coloring ? filters.only.filter((id) => coloring.categories.some((c) => c.id === id)) : []),
    [coloring, filters.only],
  );
  const unconfirmed = useMemo(() => placed.filter((e) => e.unconfirmed), [placed]);
  const inColor = useMemo(() => {
    const some = onlyUnconfirmed ? unconfirmed : placed;
    return coloring && only.length > 0 ? some.filter((e) => coloring.of(e).some((id) => only.includes(id))) : some;
  }, [placed, unconfirmed, onlyUnconfirmed, coloring, only]);
  const filtered = useMemo(() => filterEvents(inColor, { groups, from, to }), [inColor, groups, from, to]);
  // Someone who left the tree, or whom this viewer may not see, has no path.
  const path = useMemo(
    () => (data && personId && data.events.some((e) => e.personIds.includes(personId)) ? buildPath(data, personId) : null),
    [data, personId],
  );
  const pins = useMemo(() => (data ? (path?.pins ?? buildPins(data.places, filtered)) : []), [data, path, filtered]);

  const bounds = useMemo(() => yearBounds(placed), [placed]);
  /** The bars of one life keep the years of the whole family, to show when it was. */
  const pathEvents = useMemo(() => path?.pins.flatMap((p) => p.events) ?? null, [path]);
  const all = useMemo(() => bounds && histogram(pathEvents ?? placed, bounds), [pathEvents, placed, bounds]);
  const barColors = path ? null : coloring;
  const parts = useMemo(() => partsOf(barColors), [barColors]);
  const shown = useMemo(() => {
    if (!all) return [];
    const bars: number[][] = all.counts.map(() => parts.map(() => 0));
    for (const e of pathEvents ?? filtered) {
      const year = eventYear(e);
      const bar = year === null ? undefined : bars[Math.floor((year - all.start) / all.size)];
      if (!bar) continue;
      partShares([e], barColors, only).forEach((n, i) => { bar[i]! += n; });
    }
    return bars;
  }, [all, parts, barColors, only, pathEvents, filtered]);
  const counts = useMemo(() => {
    const out = Object.fromEntries(EVENT_GROUPS.map((g) => [g, 0])) as Record<EventGroup, number>;
    for (const e of placed) out[eventGroup(e.type)]++;
    return out;
  }, [placed]);
  const undatedHidden = useMemo(
    () =>
      from !== null || to !== null
        ? filterEvents(inColor, { groups, from: null, to: null }).filter((e) => eventYear(e) === null).length
        : 0,
    [inColor, groups, from, to],
  );
  const candidatePins = useMemo(
    () => choice?.candidates.map((c, i) => ({ lat: c.lat, lng: c.lng, label: String(i + 1) })) ?? NO_CANDIDATES,
    [choice],
  );
  const outline = useMemo(
    () => draft && { areaId: draft.id, color: `--group-${draft.color}`, corners: draft.corners, closed: draft.closed },
    [draft],
  );

  if (query.isPending) return <MapSkeleton />;
  if (!data) {
    return (
      <Notice text={t('page.loadFailed')}>
        <Button variant="outline" onClick={() => void query.refetch()}>{t('page.retry')}</Button>
      </Notice>
    );
  }
  if (data.events.length === 0) {
    return (
      <Notice title={t('page.emptyTitle')} text={t('page.emptyText')}>
        <Button asChild variant="outline"><Link href="/persons">{t('page.emptyAction')}</Link></Button>
      </Notice>
    );
  }

  const selected = pins.find((p) => p.id === selectedId) ?? null;
  const nearby =
    selected && selected.places.some((p) => p.location?.source !== 'area')
      ? nearbySpots(data.places, selected, selected.places.map((p) => p.key)).slice(0, 2)
      : [];
  const area = selected ? null : (data.areas.find((a) => a.id === selectedAreaId) ?? null);
  const textOf = (key: string | null) => (key && data.places.find((p) => p.key === key)?.text) || null;
  const nameOf = (id: string) => data.people[id]?.name || t('panel.unnamed');

  const selectPin = (id: string | null) => {
    setSelectedId(id);
    // Going back from a pin inside an open area leads to the area again.
    if (id === null) setSelectedAreaId(null);
  };
  const selectArea = (id: string) => {
    setSelectedId(null);
    setSelectedAreaId(id);
    setChoice(null);
    if (path) void setFilters({ person: null });
  };
  const savePin = (place: MapPlace, position: { lat: number; lng: number }, match?: PlaceCandidate) => {
    setPlacing(null);
    setChoice(null);
    // Beside another pin, the panel of the new one asks whether they are the same place.
    const beside = nearbySpots(data.places, position, [place.key]).length > 0;
    setPin.mutate(
      { placeText: place.text, ...position, match: match && { externalId: match.externalId, name: match.name } },
      { onSuccess: () => { if (beside) setSelectedId(spotId(position)); } },
    );
  };
  /** Typed coordinates can be anywhere, so the map goes there. */
  const saveTyped = (place: MapPlace, position: { lat: number; lng: number }) => {
    setPlacing(null);
    setPin.mutate({ placeText: place.text, ...position }, { onSuccess: () => setSelectedId(spotId(position)) });
  };
  const pickCandidate = (index: number) => {
    const candidate = choice?.candidates[index];
    if (choice && candidate) savePin(choice.place, { lat: candidate.lat, lng: candidate.lng }, candidate);
  };
  /** Puts a place where another one is, or back where it was. */
  const putAt = (place: MapPlace, { lat, lng, externalId, matchedName }: PlaceLocation) =>
    setPin.mutateAsync({ placeText: place.text, lat, lng, match: externalId && matchedName ? { externalId, name: matchedName } : undefined });
  const shareSpot = async (pin: Pin, target: MapPlace) => {
    const moved = pin.places.filter((p) => p.location && p.location.source !== 'area');
    try {
      for (const place of moved) await putAt(place, target.location!);
    } catch {
      return; // The mutation has said so.
    }
    setSelectedId(spotId(target.location!));
    toast(t('panel.shared', { place: moved[0]!.text, other: target.text }), {
      action: {
        label: t('panel.undo'),
        onClick: () => void Promise.all(moved.map((place) => putAt(place, place.location!))).catch(() => undefined),
      },
    });
  };
  const takeOff = (place: MapPlace) => {
    const { location } = place;
    if (!location) return;
    setSelectedId(null);
    removePin.mutate({ placeKey: place.key }, {
      onSuccess: () =>
        toast(t('panel.removed', { place: place.text }), {
          action: {
            label: t('panel.undo'),
            onClick: () => void putAt(place, location).catch(() => undefined),
          },
        }),
    });
  };
  const showPath = (id: string | null) => {
    setSelectedId(null);
    setSelectedAreaId(null);
    setChoice(null);
    void setFilters({ person: id });
  };

  const remember = (part: Partial<RememberedColor>) => {
    rememberColor(part);
    setRemembered((r) => ({ ...r, ...part }));
  };
  const chooseColor = (color: ColorChoice) => {
    remember({ choice: color });
    void setFilters({ color, only: [] });
    // Until there is someone to look from, every pin has the same color.
    setPickingRoot(color === 'branch' && rootId === null);
  };

  const endDraft = () => {
    setDraft(null);
    setCorner(null);
  };
  const drawArea = (place: MapPlace | null) => {
    setSelectedId(null);
    setSelectedAreaId(null);
    setChoice(null);
    setPlacing(null);
    setDraft({
      id: null,
      name: place ? splitPlaceText(place.text).name : '',
      // The next color in turn, so that neighbors differ.
      color: AREA_COLORS[data.areas.length % AREA_COLORS.length]!,
      corners: [],
      place: place && { key: place.key, text: place.text },
      closed: false,
    });
  };
  const editArea = (a: MapArea) => {
    const text = textOf(a.placeKey);
    setDraft({ id: a.id, name: a.name, color: a.color, corners: a.corners, place: a.placeKey && text ? { key: a.placeKey, text } : null, closed: true });
  };
  const storeDraft = (name: string) => {
    if (!draft) return;
    saveArea.mutate(
      { id: draft.id ?? undefined, name, color: draft.color, corners: draft.corners, placeKey: draft.place?.key ?? null },
      {
        onSuccess: ({ id }) => {
          endDraft();
          setSelectedAreaId(id);
        },
      },
    );
  };
  const dropArea = ({ id, ...rest }: MapArea) => {
    setSelectedAreaId(null);
    removeArea.mutate({ id }, {
      onSuccess: () =>
        toast(t('areas.removed', { name: rest.name }), {
          action: { label: t('panel.undo'), onClick: () => saveArea.mutate(rest) },
        }),
    });
  };
  const setCorners = (corners: Corner[]) => setDraft((d) => d && { ...d, corners });

  const active = groups.length > 0 || from !== null || to !== null || only.length > 0 || onlyUnconfirmed;
  const eventsShown = pathEvents ? pathEvents.length : filtered.length;
  const life = pathEvents && yearBounds(pathEvents);
  const onMap = placing !== null || draft?.closed === false;

  return (
    <div className="flex h-full min-h-[60vh] flex-col contain-size">
      <h1 className="sr-only">{t('page.title')}</h1>
      {path && personId ? (
        <PathBar name={nameOf(personId)} onClose={() => showPath(null)} />
      ) : (
        <>
          <MapFilters
            groups={groups}
            counts={counts}
            colorMode={colorMode}
            coloring={coloring}
            hasRoot={rootId !== null}
            unconfirmed={unconfirmed.length}
            onlyUnconfirmed={onlyUnconfirmed}
            active={active}
            undatedHidden={undatedHidden}
            onDrawArea={canEdit && !draft ? () => drawArea(null) : null}
            onGroups={(events) => void setFilters({ events })}
            onColorMode={chooseColor}
            onOnlyUnconfirmed={(on) => void setFilters({ unconfirmed: on })}
            onReset={() => void setFilters({ events: [], from: null, to: null, only: [], unconfirmed: false })}
          />
          {colorMode && colorMode !== 'events' && (
            <MapLegend
              mode={colorMode}
              coloring={coloring}
              only={only}
              rootName={rootId && nameOf(rootId)}
              picking={pickingRoot}
              onPicking={setPickingRoot}
              // With the mode, so that the link means the same in another browser.
              onOnly={(ids) => void setFilters({ only: ids, color: colorMode, root: colorMode === 'branch' ? rootId : root })}
              onRoot={(id) => {
                remember({ root: id });
                void setFilters({ root: id, color: 'branch', only: [] });
              }}
              spellings={canEdit && (
                <SpellingsDialog
                  people={data.people}
                  sets={data.surnameSets}
                  onSave={async (surname, others) => {
                    await setSpellings.mutateAsync({ surname, others });
                    // The colors stand for other surnames now.
                    void setFilters({ only: [] });
                  }}
                />
              )}
            />
          )}
        </>
      )}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="relative min-h-0 flex-1 overflow-hidden">
            <MapCanvas
              pins={pins}
              coloring={coloring}
              only={only}
              rings={coloring !== null || unconfirmed.length > 0}
              path={path?.line ?? null}
              areas={data.areas}
              candidates={candidatePins}
              selectedId={selected?.id ?? null}
              selectedAreaId={area?.id ?? null}
              hoveredId={hoveredId}
              placing={placing !== null}
              outline={outline}
              corner={corner}
              fitKey={choice ? `choice:${choice.place.key}` : `person:${path ? personId : ''}:${pins.length > 0}`}
              onHover={setHoveredId}
              onSelect={selectPin}
              onSelectArea={selectArea}
              onPickCandidate={pickCandidate}
              onPlace={(position) => placing && savePin(placing, position)}
              onCorners={setCorners}
              onCorner={setCorner}
              onClose={() => setDraft((d) => d && { ...d, closed: true })}
            />
            {placing && (
              <PlacingBar
                key={placing.key}
                place={placing}
                onPlace={(position) => saveTyped(placing, position)}
                onCancel={() => setPlacing(null)}
              />
            )}
            {draft && (
              <OutlineBar
                corners={draft.corners.length}
                closed={draft.closed}
                canRemoveCorner={corner !== null && draft.corners.length > 3}
                onUndo={() => setCorners(draft.corners.slice(0, -1))}
                onFinish={() => setDraft({ ...draft, closed: true })}
                onRemoveCorner={() => {
                  if (corner !== null) setCorners(draft.corners.toSpliced(corner, 1));
                  setCorner(null);
                }}
                onCancel={endDraft}
              />
            )}
          </div>
          {all && bounds && !placing && !draft && (
            <TimeStrip
              all={all}
              shown={shown}
              parts={parts}
              bounds={bounds}
              from={path ? (life?.min ?? null) : from}
              to={path ? (life?.max ?? null) : to}
              summary={
                path || eventsShown === placed.length
                  ? t('panel.events', { count: eventsShown })
                  : t('years.shown', { count: eventsShown, total: placed.length })
              }
              onChange={
                path
                  ? undefined
                  : (range, done) => {
                      setDragged(done ? null : range);
                      if (done) void setFilters(range);
                    }
              }
            />
          )}
        </div>
        <aside
          aria-label={t('panel.label')}
          className={cn(
            'flex h-[45%] min-h-0 shrink-0 flex-col border-t bg-background md:h-auto md:w-80 md:border-l md:border-t-0 lg:w-96',
            // A phone needs the whole screen to find the spot.
            onMap && 'max-md:hidden',
          )}
        >
          {draft?.closed ? (
            <AreaForm
              key={draft.id ?? 'new'}
              name={draft.name}
              color={draft.color}
              isNew={draft.id === null}
              standsFor={draft.place?.text ?? null}
              saving={saveArea.isPending}
              onColor={(color) => setDraft({ ...draft, color })}
              onSave={storeDraft}
              onCancel={endDraft}
            />
          ) : path && personId ? (
            <PathPanel data={data} personId={personId} path={path} selectedId={selectedId} hoveredId={hoveredId} onSelect={setSelectedId} onHover={setHoveredId} />
          ) : selected ? (
            <PinPanel
              key={selected.id}
              pin={selected}
              people={data.people}
              coloring={coloring}
              canEdit={canEdit}
              nearby={nearby}
              onBack={() => setSelectedId(null)}
              onShowPath={showPath}
              onMove={setPlacing}
              onRemove={takeOff}
              onShowArea={(place) => {
                const own = data.areas.find((a) => a.placeKey === place.key);
                if (own) selectArea(own.id);
              }}
              onUseSpot={(place) => void shareSpot(selected, place)}
            />
          ) : area ? (
            <AreaPanel
              key={area.id}
              area={area}
              pins={pins}
              standsFor={textOf(area.placeKey)}
              canEdit={canEdit}
              onBack={() => setSelectedAreaId(null)}
              onSelectPin={setSelectedId}
              onHover={setHoveredId}
              onEdit={() => editArea(area)}
              onRemove={() => dropArea(area)}
            />
          ) : null}
          {/* Hidden, not removed: a search over the whole list goes on, and the scroll position stays. */}
          <div className={cn('flex min-h-0 flex-1 flex-col', (draft?.closed || path || selected || area) && 'hidden')}>
            {personId && !path && (
              <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2 text-sm text-muted-foreground">
                <p className="flex-1">{t('path.empty')}</p>
                <Button variant="ghost" size="sm" className="max-md:h-11" onClick={() => showPath(null)}>{t('path.showAll')}</Button>
              </div>
            )}
            <PlaceList
              pins={pins}
              places={data.places}
              areas={data.areas}
              hoveredId={hoveredId}
              canEdit={canEdit}
              lookupAvailable={data.lookupAvailable}
              choice={choice}
              onChoice={setChoice}
              onPick={pickCandidate}
              onSelect={setSelectedId}
              onHover={setHoveredId}
              onSelectArea={selectArea}
              onDrawArea={drawArea}
              onPlaceByHand={(place) => {
                setChoice(null);
                setPlacing(place);
              }}
              onPlaced={refresh}
            />
          </div>
        </aside>
      </div>
    </div>
  );
}

function Notice({ title, text, children }: { title?: string; text: string; children: React.ReactNode }) {
  return (
    <div className="flex h-full min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
      <MapPin className="size-6 text-muted-foreground" aria-hidden />
      {title && <h1 className="text-lg font-medium">{title}</h1>}
      <p className="max-w-sm text-sm text-muted-foreground">{text}</p>
      {children}
    </div>
  );
}
