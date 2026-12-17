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
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 border-b pb-5">
      <div className="min-w-0">
        <h1 className="truncate text-2xl font-semibold tracking-tight">{familyName ?? t('fallbackTitle')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{facts.join(' · ')}</p>
      </div>
      <div className="flex items-center gap-2">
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

  const yearsText = (r: LifeChart['generations'][number]['rows'][number]) => {
    const prefix = r.approximate ? '~' : '';
    if (r.end == null) return t('bornOnly', { birth: `${prefix}${r.birth}` });
    const age = r.end - r.birth;
    return r.death != null
      ? t('range', { birth: `${prefix}${r.birth}`, death: r.death, age })
      : t('living', { birth: `${prefix}${r.birth}`, age });
  };

  return (
    <section className="rounded-xl border bg-card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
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
          {chart.generations.map((g) => (
            <div key={g.index}>
              <div className="grid h-8 grid-cols-1 items-end border-b sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
                <span className="pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {t('generation', { n: roman(g.index + 1) })}
                </span>
                <span className="hidden sm:block" />
              </div>
              {g.rows.map((r) => (
                <div key={r.id} className="grid grid-cols-1 items-center pt-2 sm:h-10 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] sm:pt-0">
                  <div className="flex min-w-0 items-baseline justify-between gap-3 pr-3">
                    <Link href={`/tree?focus=${r.id}`} className="truncate text-sm hover:underline">
                      <PersonName givenName={r.givenName} surname={r.surname} />
                    </Link>
                    {/* On phones the years sit beside the name: the track is too narrow to label. */}
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground sm:hidden">{yearsText(r)}</span>
                  </div>
                  <div className="relative h-6 sm:h-10">
                    {ticks.map((y) => (
                      <span key={y} className="absolute inset-y-0 w-px bg-border/60" style={{ left: at(y) }} aria-hidden />
                    ))}
                    {r.end != null ? (
                      <span
                        className="absolute top-[7px] h-2.5 rounded-full sm:top-[15px]"
                        style={{
                          left: at(r.birth),
                          width: `max(10px, ${((r.end - r.birth) / span) * 100}%)`,
                          backgroundColor: `var(--sex-${r.sex === 'M' ? 'male' : r.sex === 'F' ? 'female' : 'unknown'})`,
                        }}
                        aria-hidden
                      />
                    ) : (
                      <span
                        className="absolute top-[7px] size-2.5 rounded-full sm:top-[15px]"
                        style={{
                          left: at(r.birth),
                          backgroundColor: `var(--sex-${r.sex === 'M' ? 'male' : r.sex === 'F' ? 'female' : 'unknown'})`,
                        }}
                        aria-hidden
                      />
                    )}
                    <span
                      className="absolute top-[11px] hidden whitespace-nowrap pl-2 text-xs tabular-nums text-muted-foreground sm:block"
                      style={{ left: at(r.end ?? r.birth) }}
                    >
                      {yearsText(r)}
                    </span>
                  </div>
                </div>
              ))}
              {g.more > 0 && (
                <p className="py-1.5 text-xs text-muted-foreground">{t('more', { count: g.more })}</p>
              )}
            </div>
          ))}

          <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
            <span className="hidden sm:block" />
            <div className="relative h-5 text-[11px] tabular-nums text-muted-foreground" aria-hidden>
              {ticks.map((y, i) => (
                <span
                  key={y}
                  className={cn('absolute', i === 0 ? '' : i === ticks.length - 1 ? '-translate-x-full' : '-translate-x-1/2')}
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

  const Ghost = ({ id, label }: { id: string; label: string }) => canEdit ? (
    <Link
      href={`/tree?focus=${id}`}
      className="flex h-11 flex-1 items-center justify-center rounded-lg border-[1.5px] border-dashed border-muted-foreground/40 bg-card text-xs font-medium text-primary hover:border-primary hover:bg-accent"
    >
      {label}
    </Link>
  ) : (
    <span className="flex h-11 flex-1 items-center justify-center rounded-lg border-[1.5px] border-dashed border-muted-foreground/30 text-xs text-muted-foreground">
      ?
    </span>
  );

  return (
    <section className="rounded-xl border bg-card p-5 sm:p-6">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold">{t('title')}</h2>
        {frontier.total > frontier.people.length && <SectionLink href="/tree">{t('openTree')}</SectionLink>}
      </div>
      <p className="mb-5 text-sm text-muted-foreground">
        {frontier.total > 0 ? t('description', { count: frontier.total }) : t('empty')}
      </p>
      {frontier.people.length > 0 && (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))] gap-x-8 gap-y-6">
          {frontier.people.map((p) => {
            const l = lifespanParts(p.birthDate, p.deathDate, p.isLiving);
            const yearsLabel = l.kind === 'range' ? `${l.birth}–${l.death}`
              : l.kind === 'living' || l.kind === 'born' ? `b. ${l.birth}`
              : l.kind === 'died' ? `d. ${l.death}` : '';
            return (
              <li key={p.id} className="flex flex-col items-center">
                <div className="flex w-full gap-2.5">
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
                    'h-3.5 border-[1.5px] border-t-0 border-dashed border-muted-foreground/40',
                    p.parentCount === 0 ? 'w-1/2 rounded-b-md' : 'w-0 border-r-0',
                  )}
                  aria-hidden
                />
                <span className="h-3 border-l-[1.5px] border-dashed border-muted-foreground/40" aria-hidden />
                <Link
                  href={`/tree?focus=${p.id}`}
                  className="flex w-full items-stretch overflow-hidden rounded-lg border bg-card hover:bg-accent"
                >
                  <SexMark sex={p.sex} className="w-1 rounded-none" />
                  <span className="min-w-0 px-3 py-2">
                    <span className="block truncate text-sm">
                      <PersonName givenName={p.givenName} surname={p.surname} />
                    </span>
                    <span className="block text-xs tabular-nums text-muted-foreground">
                      {yearsLabel}
                      {yearsLabel && ' · '}
                      {p.parentCount === 0 ? t('noParents') : t('oneParent')}
                    </span>
                  </span>
                </Link>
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
    <section className="rounded-xl border bg-card p-5 sm:p-6">
      <h2 className="mb-3.5 text-sm font-semibold">{t('title', { days })}</h2>
      <ol className="grid grid-cols-7 gap-1" aria-label={t('calendarLabel', { days })}>
        {Array.from({ length: days }, (_, i) => {
          const d = dayAt(i);
          return (
            <li
              key={i}
              className={cn(
                'relative flex h-10 flex-col items-center justify-center rounded-md text-[11px]',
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
