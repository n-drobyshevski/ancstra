'use client';

import dynamic from 'next/dynamic';
import { useCallback, useMemo, useState } from 'react';
import { MapPin } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { parseAsArrayOf, parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { useHasPermission } from '@/lib/auth/use-has-permission';
import { buildPath, buildPins, EVENT_GROUPS, eventYear, filterEvents, spotId, yearBounds } from '@/lib/map/pins';
import type { MapPlace } from '@/lib/map/map-data';
import type { PlaceCandidate } from '@/lib/map/geonames';
import { trpc } from '@/lib/trpc/client';
import { cn } from '@/lib/utils';
import { MapFilters } from './map-filters';
import { MapSkeleton } from './map-skeleton';
import { PathPanel } from './path-panel';
import { PinPanel } from './pin-panel';
import { PlaceList } from './place-list';
import { PlacingBar } from './placing-bar';
import type { CandidatePin } from './map-canvas';

// MapLibre is about 1 MB and draws with WebGL, so it loads in the browser only.
const MapCanvas = dynamic(() => import('./map-canvas'), {
  ssr: false,
  loading: () => <div className="light absolute inset-0 bg-muted" />,
});

const parsers = {
  /** Whose path is shown. */
  person: parseAsString,
  events: parseAsArrayOf(parseAsStringLiteral(EVENT_GROUPS)).withDefault([]),
  from: parseAsInteger,
  to: parseAsInteger,
};

/** A place whose name fits several spots, open in the list and drawn as numbers. */
export interface OpenChoice {
  place: MapPlace;
  candidates: PlaceCandidate[];
}

const NO_CANDIDATES: CandidatePin[] = [];

export function MapPageClient() {
  const t = useTranslations('map');
  const canEdit = useHasPermission('event:edit');
  const utils = trpc.useUtils();
  const query = trpc.map.data.useQuery(undefined, { staleTime: 60_000, refetchOnMount: 'always' });
  const data = query.data;

  const [filters, setFilters] = useQueryStates(parsers, { history: 'replace' });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [placing, setPlacing] = useState<MapPlace | null>(null);
  const [choice, setChoice] = useState<OpenChoice | null>(null);

  const refresh = useCallback(() => utils.map.data.invalidate(), [utils]);
  const onError = () => toast.error(t('panel.saveFailed'));
  const setPin = trpc.map.setPin.useMutation({ onSuccess: refresh, onError });
  const removePin = trpc.map.removePin.useMutation({ onSuccess: refresh, onError });

  const bounds = useMemo(() => (data ? yearBounds(data.events) : null), [data]);
  const { events: groups, from, to, person: personId } = filters;
  const filtered = useMemo(() => (data ? filterEvents(data.events, { groups, from, to }) : []), [data, groups, from, to]);
  // Someone who left the tree, or whom this viewer may not see, has no path.
  const path = useMemo(() => (data && personId && data.people[personId] !== undefined ? buildPath(data, personId) : null), [data, personId]);
  const pins = useMemo(() => (data ? (path?.pins ?? buildPins(data.places, filtered)) : []), [data, path, filtered]);
  const undatedHidden = useMemo(
    () =>
      data && (from !== null || to !== null)
        ? filterEvents(data.events, { groups, from: null, to: null }).filter((e) => eventYear(e) === null).length
        : 0,
    [data, groups, from, to],
  );
  const candidatePins = useMemo(
    () => choice?.candidates.map((c, i) => ({ lat: c.lat, lng: c.lng, label: String(i + 1) })) ?? NO_CANDIDATES,
    [choice],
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

  const savePin = (place: MapPlace, position: { lat: number; lng: number }, match?: PlaceCandidate) => {
    setPlacing(null);
    setChoice(null);
    setPin.mutate({ placeText: place.text, ...position, match: match && { externalId: match.externalId, name: match.name } });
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
  const takeOff = (place: MapPlace) => {
    const { location } = place;
    if (!location) return;
    setSelectedId(null);
    removePin.mutate({ placeKey: place.key }, {
      onSuccess: () =>
        toast(t('panel.removed', { place: place.text }), {
          action: {
            label: t('panel.undo'),
            onClick: () =>
              setPin.mutate({
                placeText: place.text,
                lat: location.lat,
                lng: location.lng,
                match:
                  location.externalId && location.matchedName
                    ? { externalId: location.externalId, name: location.matchedName }
                    : undefined,
              }),
          },
        }),
    });
  };
  const showPath = (id: string | null) => {
    setSelectedId(null);
    setChoice(null);
    void setFilters({ person: id });
  };

  return (
    <div className="flex h-full min-h-[60vh] flex-col contain-size">
      <h1 className="sr-only">{t('page.title')}</h1>
      <MapFilters
        groups={groups}
        from={from}
        to={to}
        bounds={bounds}
        undatedHidden={undatedHidden}
        disabled={path !== null}
        onChange={(next) => void setFilters(next)}
      />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <MapCanvas
            pins={pins}
            path={path?.line ?? null}
            candidates={candidatePins}
            selectedId={selected?.id ?? null}
            placing={placing !== null}
            fitKey={choice ? `choice:${choice.place.key}` : `person:${personId ?? ''}:${pins.length > 0}`}
            onSelect={setSelectedId}
            onPickCandidate={pickCandidate}
            onPlace={(position) => placing && savePin(placing, position)}
          />
          {placing && (
            <PlacingBar
              key={placing.key}
              place={placing}
              onPlace={(position) => saveTyped(placing, position)}
              onCancel={() => setPlacing(null)}
            />
          )}
        </div>
        <aside
          aria-label={t('panel.label')}
          className={cn(
            'flex h-[45%] min-h-0 shrink-0 flex-col border-t bg-background md:h-auto md:w-80 md:border-l md:border-t-0 lg:w-96',
            // A phone needs the whole screen to find the spot.
            placing && 'max-md:hidden',
          )}
        >
          {path && personId ? (
            <PathPanel data={data} personId={personId} pins={pins} selectedId={selectedId} onSelect={setSelectedId} onClose={() => showPath(null)} />
          ) : selected ? (
            <PinPanel
              key={selected.id}
              pin={selected}
              people={data.people}
              canEdit={canEdit}
              onBack={() => setSelectedId(null)}
              onShowPath={showPath}
              onMove={setPlacing}
              onRemove={takeOff}
            />
          ) : null}
          {/* Hidden, not removed: a search over the whole list goes on, and the scroll position stays. */}
          <div className={cn('flex min-h-0 flex-1 flex-col', (path || selected) && 'hidden')}>
            {personId && !path && (
              <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2 text-sm text-muted-foreground">
                <p className="flex-1">{t('path.empty')}</p>
                <Button variant="ghost" size="sm" className="max-md:h-11" onClick={() => showPath(null)}>{t('path.showAll')}</Button>
              </div>
            )}
            <PlaceList
              pins={pins}
              places={data.places}
              canEdit={canEdit}
              lookupAvailable={data.lookupAvailable}
              choice={choice}
              onChoice={setChoice}
              onPick={pickCandidate}
              onSelect={setSelectedId}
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
