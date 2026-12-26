import { isKnownLiving } from '@ancstra/shared/living';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RoleGate } from '@/components/auth/role-gate';
import { SexMark, PersonName } from '@/components/tree/detail-sections';
import { lifespanParts } from '@/lib/tree/lifespan';
import { percent } from '@/lib/dashboard/overview';
import type { Anniversary } from '@/lib/dashboard/overview';
import type { FrontierPerson, TreeOverview } from '@/lib/cache/dashboard-overview';
import { roman, type LifeChart } from '@/lib/dashboard/lives';
import { getFormatRelativeTime } from '@/lib/format-server';
import { cn } from '@/lib/utils';

/* -------------------------------------------------------------------------- */
/*  Shared bits                                                                */
/* -------------------------------------------------------------------------- */

export function Section({
  title, description, action, children, className,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('min-w-0', className)}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action}
      </div>
      {description && <p className="-mt-1.5 mb-3 text-sm text-muted-foreground">{description}</p>}
      {children}
    </section>
  );
}

function SectionLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="shrink-0 text-xs text-muted-foreground hover:text-foreground hover:underline">
      {children}
    </Link>
  );
}

/* -------------------------------------------------------------------------- */
/*  Intro                                                                      */
/* -------------------------------------------------------------------------- */

export async function DashboardIntro({
  familyName, overview, birthSpan,
}: {
  familyName: string | null;
  overview: TreeOverview;
  /** Earliest and latest birth year, read from the dates as written. */
  birthSpan: { from: number; to: number } | null;
}) {
  const t = await getTranslations('dashboard.overview');
  const facts: string[] = [t('facts.people', { count: overview.total })];
  if (overview.generations > 1) facts.push(t('facts.generations', { count: overview.generations }));
  if (birthSpan) {
    facts.push(
      birthSpan.from === birthSpan.to
        ? t('facts.bornIn', { year: birthSpan.from })
        : t('facts.bornRange', { from: birthSpan.from, to: birthSpan.to }),
    );
  }
  if (overview.places[0]) facts.push(overview.places[0].place);

  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 border-b pb-4 md:pb-5">
      <div className="min-w-0">
        <h1 className="truncate text-xl font-semibold tracking-tight md:text-2xl">{familyName ?? t('fallbackTitle')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{facts.join(' · ')}</p>
      </div>
      {/* Phones have the tree in the bottom nav and "add person" on the FAB. */}
      <div className="hidden items-center gap-2 md:flex">
        <Button variant="outline" size="sm" asChild>
          <Link href="/tree">{t('openTree')}</Link>
        </Button>
        <RoleGate permission="person:create">
          <Button size="sm" asChild>
            <Link href="/persons/new">
              <Plus className="size-4" />
              {t('addPerson')}
            </Link>
          </Button>
        </RoleGate>
      </div>
    </header>
  );
}

/* -------------------------------------------------------------------------- */
/*  Lives, by generation                                                       */
/* -------------------------------------------------------------------------- */

/** People per generation shown on phones; desktop shows every row it is given. */
const PHONE_ROWS = 2;

/**
 * One bar per person from birth to death — or to today for the living —
 * grouped by generation. Bars share one year axis, so the eye reads overlap
 * between generations directly. Colour carries sex, as on the tree cards,
 * and the legend names it; the years are printed beside every bar, so no
 * figure depends on colour.
 */
export async function LifeChartSection({ chart }: { chart: LifeChart }) {
  const t = await getTranslations('dashboard.overview.lives');
  const span = chart.toYear - chart.fromYear;
  const at = (year: number) => `${((year - chart.fromYear) / span) * 100}%`;
  const ticks: number[] = [];
  for (let y = chart.fromYear; y <= chart.toYear; y += 20) ticks.push(y);
  // Phones fit about five year labels across the track.
  const labelEvery = Math.ceil(ticks.length / 5);

  const yearsText = (r: LifeChart['generations'][number]['rows'][number]) => {
    const prefix = r.approximate ? '~' : '';
    if (r.end == null) return t('bornOnly', { birth: `${prefix}${r.birth}` });
    const age = r.end - r.birth;
    return r.death != null
      ? t('range', { birth: `${prefix}${r.birth}`, death: r.death, age })
      : t('living', { birth: `${prefix}${r.birth}`, age });
  };
  const sexColor = (sex: 'M' | 'F' | 'U') =>
    `var(--sex-${sex === 'M' ? 'male' : sex === 'F' ? 'female' : 'unknown'})`;

  return (
    <section className="rounded-xl border bg-card p-4 sm:p-6">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1.5 sm:mb-4">
        <h2 className="text-sm font-semibold">{t('title')}</h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-3.5 rounded-full" style={{ backgroundColor: 'var(--sex-male)' }} aria-hidden />
            {t('male')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-3.5 rounded-full" style={{ backgroundColor: 'var(--sex-female)' }} aria-hidden />
            {t('female')}
          </span>
          <span>{t('note')}</span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="sm:min-w-[640px]">
          <div className="relative">
            {/* Year gridlines, drawn once for the whole chart instead of in every row. */}
            <div className="pointer-events-none absolute inset-y-0 right-0 left-52 hidden sm:block" aria-hidden>
              {ticks.map((y) => (
                <span key={y} className="absolute inset-y-0 w-px bg-border/60" style={{ left: at(y) }} />
              ))}
            </div>
            {chart.generations.map((g) => (
              <div key={g.index}>
                <div className="flex h-7 items-end border-b sm:h-8">
                  <span className="pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {t('generation', { n: roman(g.index + 1) })}
                  </span>
                </div>
                {g.rows.map((r, i) => (
                  <div
                    key={r.id}
                    className={cn(
                      'grid grid-cols-1 items-center pt-1.5 sm:h-10 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] sm:pt-0',
                      // Phones show the first few of each generation; the rest are counted below.
                      i >= PHONE_ROWS && 'max-sm:hidden',
                    )}
                  >
                    <div className="flex min-w-0 items-baseline justify-between gap-3 sm:pr-3">
                      <Link href={`/tree?focus=${r.id}`} className="truncate text-sm hover:underline">
                        <PersonName givenName={r.givenName} surname={r.surname} />
                      </Link>
                      {/* On phones the years sit beside the name: the track is too narrow to label. */}
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground sm:hidden">{yearsText(r)}</span>
                    </div>
                    <div className="relative h-3 sm:h-10">
                      <span
                        className={cn(
                          'absolute top-0.5 h-2 rounded-full sm:top-[15px] sm:h-2.5',
                          r.end == null && 'w-2 sm:w-2.5',
                        )}
                        style={{
                          left: at(r.birth),
                          width: r.end != null ? `max(8px, ${((r.end - r.birth) / span) * 100}%)` : undefined,
                          backgroundColor: sexColor(r.sex),
                        }}
                        aria-hidden
                      />
                      <span
                        className={cn(
                          'absolute top-[11px] hidden whitespace-nowrap text-xs tabular-nums text-muted-foreground sm:block',
                          // A birth-only dot is drawn from the birth year rightwards; clear it.
                          r.end == null ? 'pl-4' : 'pl-2',
                        )}
                        style={{ left: at(r.end ?? r.birth) }}
                      >
                        {yearsText(r)}
                      </span>
                    </div>
                  </div>
                ))}
                {g.more + Math.max(0, g.rows.length - PHONE_ROWS) > 0 && (
                  <p className="py-1.5 text-xs text-muted-foreground sm:hidden">
                    {t('more', { count: g.more + Math.max(0, g.rows.length - PHONE_ROWS) })}
                  </p>
                )}
                {g.more > 0 && (
                  <p className="hidden py-1.5 text-xs text-muted-foreground sm:block">{t('more', { count: g.more })}</p>
                )}
              </div>
            ))}
          </div>

          <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
            <span className="hidden sm:block" />
            <div className="relative h-5 text-[11px] tabular-nums text-muted-foreground" aria-hidden>
              {ticks.map((y, i) => (
                <span
                  key={y}
                  className={cn(
                    'absolute',
                    i === 0 ? '' : i === ticks.length - 1 ? '-translate-x-full' : '-translate-x-1/2',
                    i % labelEvery !== 0 && 'max-sm:hidden',
                    // "Today" is labelled on wider screens; tick labels next to it would collide.
                    Math.abs(y - chart.nowYear) < 20 && 'sm:invisible',
                  )}
                  style={{ left: at(y) }}
                >
                  {y}
                </span>
              ))}
              <span className="absolute hidden -translate-x-1/2 font-semibold text-primary sm:inline" style={{ left: at(chart.nowYear) }}>
                {t('today')}
              </span>
            </div>
          </div>
        </div>
      </div>
      {chart.undated > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">{t('undated', { count: chart.undated })}</p>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Where the tree stops                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The people the tree ends with, each drawn as a small pedigree: their card,
 * and dashed empty slots for the parents not yet recorded — the same dashed
 * language the tree uses for "add here".
 */
export async function FrontierSection({
  frontier, canEdit,
}: {
  frontier: { people: FrontierPerson[]; total: number };
  canEdit: boolean;
}) {
  const t = await getTranslations('dashboard.overview.frontier');

  const Ghost = ({ id, label, className }: { id: string; label: string; className?: string }) => canEdit ? (
    <Link
      href={`/tree?focus=${id}`}
      className={cn(
        'flex h-11 flex-1 items-center justify-center rounded-lg border-[1.5px] border-dashed border-muted-foreground/40 bg-card px-3 text-xs font-medium text-primary hover:border-primary hover:bg-accent',
        className,
      )}
    >
      {label}
    </Link>
  ) : (
    <span
      className={cn(
        'flex h-11 flex-1 items-center justify-center rounded-lg border-[1.5px] border-dashed border-muted-foreground/30 px-3 text-xs text-muted-foreground',
        className,
      )}
    >
      ?
    </span>
  );

  return (
    <section className="rounded-xl border bg-card p-4 sm:p-6">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold">{t('title')}</h2>
        {frontier.total > frontier.people.length && <SectionLink href="/tree">{t('openTree')}</SectionLink>}
      </div>
      <p className="mb-4 text-sm text-muted-foreground sm:mb-5">
        {frontier.total > 0 ? t('description', { count: frontier.total }) : t('empty')}
      </p>
      {frontier.people.length > 0 && (
        <ul className="space-y-2 sm:grid sm:grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))] sm:gap-x-8 sm:gap-y-6 sm:space-y-0">
          {frontier.people.map((p) => {
            const l = lifespanParts(p.birthDate, p.deathDate, isKnownLiving(p));
            const yearsLabel = l.kind === 'range' ? `${l.birth}–${l.death}`
              : l.kind === 'living' || l.kind === 'born' ? `b. ${l.birth}`
              : l.kind === 'died' ? `d. ${l.death}` : '';
            return (
              // Phones: one row, the person then a single dashed slot for the missing parents.
              // Wider screens: a small pedigree, the empty parent slots above the person.
              <li key={p.id} className="flex items-stretch gap-2 sm:flex-col sm:items-center sm:gap-0">
                <div className="hidden w-full gap-2.5 sm:flex">
                  {p.parentCount === 0 ? (
                    <>
                      <Ghost id={p.id} label={t('addFather')} />
                      <Ghost id={p.id} label={t('addMother')} />
                    </>
                  ) : (
                    <Ghost id={p.id} label={t('addParent')} />
                  )}
                </div>
                <span
                  className={cn(
                    'hidden h-3.5 border-[1.5px] border-t-0 border-dashed border-muted-foreground/40 sm:block',
                    p.parentCount === 0 ? 'w-1/2 rounded-b-md' : 'w-0 border-r-0',
                  )}
                  aria-hidden
                />
                <span className="hidden h-3 border-l-[1.5px] border-dashed border-muted-foreground/40 sm:block" aria-hidden />
                <Link
                  href={`/tree?focus=${p.id}`}
                  className="flex min-w-0 flex-1 items-stretch overflow-hidden rounded-lg border bg-card hover:bg-accent sm:w-full sm:flex-none"
                >
                  <SexMark sex={p.sex} className="w-1 rounded-none" />
                  <span className="min-w-0 px-3 py-2">
                    <span className="block truncate text-sm">
                      <PersonName givenName={p.givenName} surname={p.surname} />
                    </span>
                    <span className="block truncate text-xs tabular-nums text-muted-foreground">
                      {yearsLabel}
                      {yearsLabel && ' · '}
                      {p.parentCount === 0 ? t('noParents') : t('oneParent')}
                    </span>
                  </span>
                </Link>
                <Ghost
                  id={p.id}
                  label={p.parentCount === 0 ? t('addParents') : t('addParent')}
                  className="h-auto min-h-11 flex-none sm:hidden"
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Next 14 days                                                               */
/* -------------------------------------------------------------------------- */

export async function ComingUpSection({
  anniversaries, todayIso, days, yearOnlyBirths, totalBirths,
}: {
  anniversaries: Anniversary[];
  todayIso: string;
  days: number;
  /** Birth dates with a year but no day and month — they can't be placed on a calendar. */
  yearOnlyBirths: number;
  totalBirths: number;
}) {
  const t = await getTranslations('dashboard.overview.comingUp');
  const format = await getFormatter();
  const today = new Date(`${todayIso}T00:00:00Z`);
  const dayAt = (offset: number) => new Date(today.getTime() + offset * 86_400_000);
  const marked = new Set(anniversaries.map((a) => a.offset));

  return (
    <section className="rounded-xl border bg-card p-4 sm:p-6">
      <h2 className="mb-3.5 text-sm font-semibold">{t('title', { days })}</h2>
      <ol className="grid grid-cols-7 gap-1" aria-label={t('calendarLabel', { days })}>
        {Array.from({ length: days }, (_, i) => {
          const d = dayAt(i);
          return (
            <li
              key={i}
              className={cn(
                'relative flex h-11 flex-col items-center justify-center rounded-md pb-1.5 text-[11px]',
                i === 0 ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
              )}
            >
              <span>{format.dateTime(d, { weekday: 'short', timeZone: 'UTC' })}</span>
              <span className={cn('text-[13px] font-semibold tabular-nums', i !== 0 && marked.has(i) && 'text-foreground')}>
                {format.dateTime(d, { day: 'numeric', timeZone: 'UTC' })}
              </span>
              {marked.has(i) && (
                <span
                  className={cn('absolute bottom-1 size-1 rounded-full', i === 0 ? 'bg-primary-foreground' : 'bg-primary')}
                  aria-label={t('hasEvent')}
                />
              )}
            </li>
          );
        })}
      </ol>

      {anniversaries.length > 0 ? (
        <ul className="mt-4 space-y-3">
          {anniversaries.map((a) => (
            <li key={`${a.personId}-${a.eventType}`} className="grid grid-cols-[4.5rem_1fr] gap-3">
              <span className={cn('pt-px text-xs tabular-nums', a.offset === 0 ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
                {a.offset === 0 ? t('today') : a.offset === 1 ? t('tomorrow')
                  : format.dateTime(dayAt(a.offset), { day: 'numeric', month: 'short', timeZone: 'UTC' })}
              </span>
              <div className="min-w-0">
                <Link href={`/tree?focus=${a.personId}`} className="block truncate text-sm hover:underline">
                  <PersonName givenName={a.givenName} surname={a.surname} />
                </Link>
                <p className="text-xs text-muted-foreground">
                  {a.eventType === 'birth'
                    ? (a.isLiving
                      ? t('turns', { years: a.years })
                      : t('bornYearsAgo', { year: a.eventYear, years: a.years }))
                    : t('diedYearsAgo', { year: a.eventYear, years: a.years })}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3.5 text-sm text-muted-foreground">
          {t('empty')}
          {yearOnlyBirths > 0 && <> {t('yearOnly', { count: yearOnlyBirths, total: totalBirths })}</>}
        </p>
      )}
      {anniversaries.length === 0 && yearOnlyBirths > 0 && (
        <Link href="/persons?sort=born&dir=asc" className="mt-2 inline-block text-sm font-medium text-primary hover:underline">
          {t('addDates')}
        </Link>
      )}
    </section>
  );
}
/* -------------------------------------------------------------------------- */
/*  Coverage: meter list                                                       */
/* -------------------------------------------------------------------------- */

export async function CoverageSection({ overview }: { overview: TreeOverview }) {
  const t = await getTranslations('dashboard.overview.coverage');
  const c = overview.coverage;
  const rows = [
    { key: 'birthDate', label: t('birthDate'), have: c.birthDate, of: overview.total, href: '/persons?sort=born&dir=asc' },
    { key: 'birthPlace', label: t('birthPlace'), have: c.birthPlace, of: overview.total, href: '/persons?sort=compl&dir=asc' },
    // Death dates only make sense for people who have died.
    ...(overview.deceased > 0
      ? [{ key: 'deathDate', label: t('deathDate'), have: c.deathDate, of: overview.deceased, href: '/persons?living=deceased&sort=died&dir=asc' }]
      : []),
    { key: 'parents', label: t('bothParents'), have: c.bothParents, of: overview.total, href: '/tree' },
    { key: 'sources', label: t('sources'), have: c.sources, of: overview.total, href: '/persons?citations=none' },
  ];

  return (
    <Section
      title={t('title')}
      action={<SectionLink href="/analytics/quality">{t('details')}</SectionLink>}
    >
      <ul className="space-y-3">
        {rows.map((r) => {
          const pct = percent(r.have, r.of);
          const missing = r.of - r.have;
          return (
            <li key={r.key}>
              <Link
                href={r.href}
                className="group block"
                title={missing > 0 ? t('missingTitle', { count: missing }) : t('completeTitle')}
              >
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="group-hover:underline">{r.label}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {t('figure', { have: r.have, of: r.of })}
                  </span>
                </div>
                <div
                  className="mt-1 h-1.5 rounded-full bg-primary/12"
                  role="meter"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  aria-label={r.label}
                >
                  {pct > 0 && <div className="h-full rounded-full bg-primary/80" style={{ width: `${pct}%` }} />}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Activity (compact)                                                         */
/* -------------------------------------------------------------------------- */

export async function ActivitySection({
  items,
}: {
  items: { id: string; summary: string; createdAt: string }[];
}) {
  const t = await getTranslations('dashboard.overview.activity');
  const formatRelative = await getFormatRelativeTime();
  return (
    <Section title={t('title')} action={<SectionLink href="/activity">{t('viewAll')}</SectionLink>}>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className="flex items-baseline gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate" title={item.summary}>{item.summary}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatRelative(item.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Members (owners)                                                           */
/* -------------------------------------------------------------------------- */

export async function MembersLine({ total, pending }: { total: number; pending: number }) {
  const t = await getTranslations('dashboard.overview.members');
  return (
    <Section title={t('title')} action={<SectionLink href="/settings/members">{t('manage')}</SectionLink>}>
      <p className="text-sm text-muted-foreground">
        {t('summary', { count: total })}
        {pending > 0 && <> · {t('pending', { count: pending })}</>}
      </p>
    </Section>
  );
}
