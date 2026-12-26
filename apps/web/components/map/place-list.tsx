'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { MapArea } from '@/lib/map/areas';
import type { MapPlace } from '@/lib/map/map-data';
import { yearsLabel, type Pin } from '@/lib/map/pins';
import { trpc } from '@/lib/trpc/client';
import { cn } from '@/lib/utils';
import type { LookUpAnswer } from '@/server/api/routers/map';
import { AreaList } from './area-panels';
import type { OpenChoice } from './map-page-client';
import { PlaceText, ROW, ROW_BUTTON } from './place-row';

interface PlaceListProps {
  pins: readonly Pin[];
  places: readonly MapPlace[];
  areas: readonly MapArea[];
  /** Pointed at on the map. */
  hoveredId: string | null;
  canEdit: boolean;
  lookupAvailable: boolean;
  choice: OpenChoice | null;
  onChoice: (choice: OpenChoice | null) => void;
  onPick: (candidate: number) => void;
  onSelect: (pinId: string) => void;
  onHover: (pinId: string | null) => void;
  onSelectArea: (areaId: string) => void;
  onPlaceByHand: (place: MapPlace) => void;
  /** Without a place, the area stands for nothing in the tree. */
  onDrawArea: (place: MapPlace | null) => void;
  onPlaced: () => Promise<unknown>;
}

const bringIntoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' });

/** The map as text: places with a pin, places that still need one, and areas. */
export function PlaceList(props: PlaceListProps) {
  const { pins, places, areas, hoveredId, canEdit, onSelect, onHover, onSelectArea, onDrawArea } = props;
  const t = useTranslations('map.panel');
  const unplaced = places.filter((p) => !p.location);
  const nothingPlaced = unplaced.length === places.length;

  return (
    <Tabs defaultValue={nothingPlaced && canEdit ? 'unplaced' : 'placed'} className="min-h-0 flex-1 gap-0">
      <div className="shrink-0 border-b px-3 py-2">
        <TabsList className="w-full max-md:h-11!">
          <TabsTrigger value="placed">{t('onMap', { count: pins.length })}</TabsTrigger>
          <TabsTrigger value="unplaced">{t('notOnMap', { count: unplaced.length })}</TabsTrigger>
          {(canEdit || areas.length > 0) && <TabsTrigger value="areas">{t('areas', { count: areas.length })}</TabsTrigger>}
        </TabsList>
      </div>
      <TabsContent value="placed" className="min-h-0 overflow-y-auto">
        {pins.length === 0 ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            {t(!nothingPlaced ? 'nothingMatches' : canEdit ? 'nothingPlaced' : 'nothingPlacedViewer')}
          </p>
        ) : (
          <ul className="divide-y">
            {pins.map((pin) => (
              <li key={pin.id}>
                <button
                  type="button"
                  onClick={() => onSelect(pin.id)}
                  onMouseEnter={() => onHover(pin.id)}
                  onMouseLeave={() => onHover(null)}
                  onFocus={() => onHover(pin.id)}
                  onBlur={() => onHover(null)}
                  className={cn(ROW, ROW_BUTTON, pin.id === hoveredId && 'bg-accent')}
                >
                  <PlaceText
                    text={pin.title}
                    aside={<>{t('events', { count: pin.events.length })}<span className="block">{yearsLabel(pin.events)}</span></>}
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
      </TabsContent>
      {/* Stays mounted, so a search over the whole list goes on behind the other tab. */}
      <TabsContent value="unplaced" forceMount className="min-h-0 overflow-y-auto data-[state=inactive]:hidden">
        <Unplaced {...props} unplaced={unplaced} />
      </TabsContent>
      <TabsContent value="areas" className="min-h-0 overflow-y-auto">
        <AreaList areas={areas} pins={pins} canEdit={canEdit} onSelect={onSelectArea} onDraw={() => onDrawArea(null)} />
      </TabsContent>
    </Tabs>
  );
}

const ACTION = 'text-primary hover:text-primary max-md:h-11';

/** Show new pins while a long search is still going. */
const REFRESH_EVERY = 10;

function Unplaced({
  unplaced, canEdit, lookupAvailable, choice, onChoice, onPick, onPlaceByHand, onDrawArea, onPlaced,
}: PlaceListProps & { unplaced: MapPlace[] }) {
  const t = useTranslations('map.unplaced');
  const tPanel = useTranslations('map.panel');
  const locale = useLocale() as 'en' | 'ru';
  const lookUp = trpc.map.lookUp.useMutation();

  const [answers, setAnswers] = useState<Record<string, LookUpAnswer>>({});
  const [searching, setSearching] = useState<string | null>(null);
  const [run, setRun] = useState<{ done: number; total: number } | null>(null);
  const [failure, setFailure] = useState<Extract<LookUpAnswer, { status: 'failed' }>['reason'] | null>(null);
  const [result, setResult] = useState<{ placed: number; choose: number } | null>(null);
  /** After a long search, the places that wait for a choice go to the top. */
  const [first, setFirst] = useState<readonly string[]>([]);
  const stopped = useRef(false);
  useEffect(() => {
    stopped.current = false;
    return () => {
      stopped.current = true;
    };
  }, []);

  if (unplaced.length === 0) return <p className="px-4 py-3 text-sm text-muted-foreground">{t('allDone')}</p>;

  const findOne = async (place: MapPlace): Promise<LookUpAnswer> => {
    setSearching(place.key);
    let answer: LookUpAnswer;
    try {
      answer = await lookUp.mutateAsync({ placeText: place.text, locale });
    } catch {
      answer = { status: 'failed', reason: 'unavailable' };
    }
    setSearching(null);
    if (answer.status === 'failed') setFailure(answer.reason);
    else setAnswers((all) => ({ ...all, [place.key]: answer }));
    return answer;
  };

  const find = async (place: MapPlace) => {
    setFailure(null);
    setResult(null);
    const answer = await findOne(place);
    if (answer.status === 'placed') await onPlaced();
    if (answer.status === 'choose') onChoice({ place, candidates: answer.candidates });
  };

  // One at a time: the free GeoNames account has an hourly limit.
  const findAll = async () => {
    const queue = unplaced.filter((p) => !answers[p.key]);
    stopped.current = false;
    setFailure(null);
    setResult(null);
    onChoice(null);
    const undecided = unplaced.filter((p) => answers[p.key]?.status === 'choose').map((p) => p.key);
    let placed = 0;
    for (const [i, place] of queue.entries()) {
      if (stopped.current) break;
      setRun({ done: i, total: queue.length });
      const { status } = await findOne(place);
      if (status === 'failed') break;
      if (status === 'choose') undecided.push(place.key);
      if (status === 'placed' && ++placed % REFRESH_EVERY === 0) void onPlaced();
    }
    setRun(null);
    setResult({ placed, choose: undecided.length });
    setFirst(undecided);
    await onPlaced();
  };

  const busy = searching !== null || run !== null;
  const rows = [...unplaced.filter((p) => first.includes(p.key)), ...unplaced.filter((p) => !first.includes(p.key))];
  return (
    <>
      {canEdit && (
        <div className="space-y-2 border-b px-4 py-3">
          {lookupAvailable ? (
            <>
              <div className="flex items-center gap-3">
                {run ? (
                  <Button size="sm" variant="outline" className="max-md:h-11" onClick={() => { stopped.current = true; }}>{t('stop')}</Button>
                ) : (
                  <Button size="sm" className="max-md:h-11" disabled={busy || unplaced.every((p) => answers[p.key])} onClick={() => void findAll()}>
                    {t('findAll')}
                  </Button>
                )}
                <p role="status" className="text-xs text-muted-foreground">
                  {run ? t('progress', run) : result && t('result', result)}
                </p>
              </div>
              {run && <Progress value={(run.done / run.total) * 100} className="h-1" aria-label={t('progress', run)} />}
              <p className="text-xs text-muted-foreground">{t('privacy')}</p>
              {failure && <p role="alert" className="text-xs text-destructive">{t(`failed.${failure}`)}</p>}
            </>
          ) : (
            <p className="text-xs text-muted-foreground">{t('notConfigured')}</p>
          )}
        </div>
      )}
      <ul className="divide-y">
        {rows.map((place) => {
          const answer = answers[place.key];
          const open = choice?.place.key === place.key;
          return (
            <li key={place.key} className={ROW}>
              <PlaceText text={place.text} aside={tPanel('events', { count: place.events })} />
              {canEdit && (
                <div className="-ml-2.5 flex flex-wrap items-center gap-1">
                  {lookupAvailable && answer?.status !== 'none' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className={ACTION}
                      disabled={busy}
                      aria-expanded={answer?.status === 'choose' ? open : undefined}
                      onClick={() => {
                        if (open) onChoice(null);
                        else if (answer?.status === 'choose') onChoice({ place, candidates: answer.candidates });
                        else void find(place);
                      }}
                    >
                      {t(searching === place.key ? 'finding' : answer?.status === 'choose' ? 'pick' : 'find')}
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" className={ACTION} onClick={() => onPlaceByHand(place)}>{t('byHand')}</Button>
                  <Button variant="ghost" size="sm" className={ACTION} onClick={() => onDrawArea(place)}>{t('asArea')}</Button>
                </div>
              )}
              {answer?.status === 'none' && <p className="text-xs text-muted-foreground">{t('none')}</p>}
              {open && (
                <div ref={bringIntoView} className="mt-1 space-y-1">
                  <p className="text-xs font-medium">{t('choose')}</p>
                  <ol>
                    {choice.candidates.map((c, i) => (
                      <li key={c.externalId}>
                        <button
                          type="button"
                          onClick={() => onPick(i)}
                          className="-mx-2 flex min-h-9 w-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
                        >
                          <span className="w-4 shrink-0 text-right text-xs font-medium tabular-nums text-muted-foreground">{i + 1}</span>
                          <span className="min-w-0 flex-1">{c.name}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
