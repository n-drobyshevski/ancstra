'use client';

import { Suspense, useEffect, useCallback } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ChevronLeft, Pencil, Search, Sparkles } from 'lucide-react';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type { PersonDetail } from '@ancstra/shared';
import { formatGenealogicalDate } from '@ancstra/shared/date-display';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarBadge } from '@/components/ui/avatar';
import { PersonName } from '@/components/persons/persons-columns';
import { WorkspaceTabs, useVisibleWorkspaceTabs, type WorkspaceView } from './workspace-tabs';
import { useSetHeaderLeaf } from '@/lib/header-context';
import { useBadgeCounts } from '@/lib/research/badge-counts-client';
import { setLastWorkspace } from '@/lib/research/activity';
import { RecordTab } from '../record/record-tab';
import { PortraitAvatarImage } from '@/components/photos/person-portrait';
import { RoleGate } from '@/components/auth/role-gate';
import { TabContentSkeleton } from './tab-content-skeleton';
import { workspaceTabLoaders } from './tab-loaders';

// Only the Record tab is open when the page loads, so the other tabs' code
// (timeline, canvas with React Flow, factsheets, matrix…) is fetched the
// first time someone opens them instead of on every person page.
const loading = () => <TabContentSkeleton />;
const BoardTab = dynamic(workspaceTabLoaders.board, { loading });
const ConflictsTab = dynamic(workspaceTabLoaders.conflicts, { loading });
const TimelineTab = dynamic(workspaceTabLoaders.timeline, { loading });
const HintsPanel = dynamic(workspaceTabLoaders.hints, { loading });
const MatrixTab = dynamic(workspaceTabLoaders.matrix, { loading });
const CanvasTab = dynamic(workspaceTabLoaders.canvas, { loading });
const ProofTab = dynamic(workspaceTabLoaders.proof, { loading });
const FactsheetsTab = dynamic(workspaceTabLoaders.factsheets, { loading });
const ResearchBiographyTab = dynamic(workspaceTabLoaders.biography, { loading });
const ResearchLogSection = dynamic(workspaceTabLoaders['research-log'], { loading });

interface WorkspaceShellProps {
  person: PersonDetail;
  children?: React.ReactNode;
}

function getInitials(givenName: string, surname: string): string {
  const first = givenName.charAt(0).toUpperCase();
  const last = surname.charAt(0).toUpperCase();
  return `${first}${last}`.trim() || '?';
}


function ShellInner({ person, children }: WorkspaceShellProps) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  // Lens-aware: when a tab gets hidden under the user's effective role, fall
  // back to record so we never render a tab the user can't see. The visible
  // list is also the source of Ctrl+1..9 keyboard shortcuts.
  const { allTabs: visibleTabs, isVisible } = useVisibleWorkspaceTabs();
  const requestedView = (searchParams.get('view') as WorkspaceView) || 'record';
  const activeView: WorkspaceView = isVisible(requestedView) ? requestedView : 'record';
  const { conflictCount, hintCount, factsheetCount, searchAttemptCount } = useBadgeCounts(person.id);
  const t = useTranslations('persons.detail');
  const locale = useLocale();
  const birth = person.birthDate ? formatGenealogicalDate(person.birthDate, locale) : '';
  const death = person.deathDate ? formatGenealogicalDate(person.deathDate, locale) : '';
  const dates =
    birth && death ? `${birth} – ${death}`
    : birth ? t('born', { date: birth })
    : death ? t('died', { date: death })
    : '';
  const birthPlace = person.birthPlace;
  const deathPlace = person.deathPlace;
  const personName = `${person.givenName} ${person.surname}`.trim();
  useSetHeaderLeaf(personName);

  const setView = useCallback((view: WorkspaceView) => {
    const params = new URLSearchParams(searchParams.toString());
    if (view === 'record') params.delete('view');
    else params.set('view', view);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  }, [searchParams, router, pathname]);

  // Track last workspace for "Continue where you left off"
  useEffect(() => {
    setLastWorkspace({ personId: person.id, personName, view: activeView });
  }, [person.id, personName, activeView]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      const num = parseInt(e.key, 10);
      // Index against the VISIBLE tabs list — under a viewer lens this drops
      // the AI-research tabs so Ctrl+4 picks "Board" only when Board exists.
      if (num >= 1 && num <= 9 && num <= visibleTabs.length) {
        e.preventDefault();
        setView(visibleTabs[num - 1].value);
      }
      if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        setView('record');
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [setView, visibleTabs]);

  return (
    <div className="space-y-3 md:space-y-6">
      {/* Header. The tint runs to the page edges, so its negative margins
          match PagePadding at each breakpoint. */}
      <div className="-mx-3 -mt-3 bg-gradient-to-b from-primary/[0.04] to-transparent px-3 pt-3 pb-1 sm:-mx-4 sm:-mt-4 sm:px-4 sm:pt-4 md:-mx-6 md:-mt-6 md:px-6 md:pt-6 md:pb-2">
        <div className="space-y-3">
          {/* Phones: the app header already says People, so one step back
              is enough. Desktop shows Family / People / name in the app
              header instead (useSetHeaderLeaf above). */}
          <Link
            href="/persons"
            className="-ml-1.5 inline-flex h-9 items-center gap-0.5 pr-2 text-sm text-muted-foreground active:text-foreground md:hidden"
          >
            <ChevronLeft className="size-4" aria-hidden />
            {t('back')}
          </Link>
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <Avatar size="lg" className="size-12 shrink-0">
                <PortraitAvatarImage personId={person.id} name={personName} />
                <AvatarFallback className="text-base">
                  {getInitials(person.givenName, person.surname)}
                </AvatarFallback>
                {person.sex !== 'U' && (
                  <AvatarBadge className="!size-3.5 text-[8px] font-bold">
                    {person.sex === 'M' ? '♂' : '♀'}
                  </AvatarBadge>
                )}
              </Avatar>
              <div className="min-w-0">
                <h1
                  className="text-xl font-semibold leading-tight tracking-tight [overflow-wrap:anywhere] md:text-2xl"
                  style={{ viewTransitionName: `person-${person.id}` }}
                >
                  <PersonName givenName={person.givenName} surname={person.surname} />
                </h1>
                {dates && (
                  <p className="text-sm leading-snug text-muted-foreground tabular-nums">{dates}</p>
                )}
                {(birthPlace || deathPlace) && (
                  <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
                    {birthPlace && deathPlace && birthPlace !== deathPlace
                      ? `${birthPlace} – ${deathPlace}`
                      : birthPlace ?? deathPlace}
                  </p>
                )}
              </div>
            </div>

            {/* Desktop only. Phones edit from the Record tab's Vitals. */}
            <div className="hidden shrink-0 items-center gap-2 md:flex">
              {activeView !== 'record' && (
                <RoleGate permission="person:edit">
                  <Button variant="ghost" size="sm" onClick={() => setView('record')}>
                    <Pencil className="mr-1.5" />
                    {t('edit')}
                  </Button>
                </RoleGate>
              )}
              <RoleGate permission="ai:research">
                <Button variant="outline" size="sm">
                  <Search className="mr-1.5" />
                  {t('searchSources')}
                </Button>
              </RoleGate>
              <RoleGate permission="ai:research">
                <Button variant="default" size="sm">
                  <Sparkles className="mr-1.5" />
                  {t('askAi')}
                </Button>
              </RoleGate>
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <WorkspaceTabs
        conflictCount={conflictCount}
        hintCount={hintCount}
        factsheetCount={factsheetCount}
        searchAttemptCount={searchAttemptCount}
      />

      {/* Tab content — keyed for enter animation */}
      <div key={activeView} className="animate-tab-enter scroll-mt-24" data-view={activeView}>
        {children ?? (
          <>
            {activeView === 'record' && <RecordTab person={person} />}
            {activeView === 'board' && <BoardTab personId={person.id} />}
            {activeView === 'matrix' && (
              <MatrixTab personId={person.id} personName={personName} />
            )}
            {activeView === 'conflicts' && <ConflictsTab personId={person.id} />}
            {activeView === 'timeline' && (
              <TimelineTab personId={person.id} events={person.events} />
            )}
            {activeView === 'canvas' && <CanvasTab personId={person.id} />}
            {activeView === 'hints' && (
              <HintsPanel
                personId={person.id}
                localPerson={{
                  givenName: person.givenName,
                  surname: person.surname,
                  birthDate: person.birthDate ?? null,
                  deathDate: person.deathDate ?? null,
                }}
              />
            )}
            {activeView === 'proof' && (
              <ProofTab personId={person.id} personName={personName} />
            )}
            {activeView === 'factsheets' && <FactsheetsTab personId={person.id} />}
            {activeView === 'biography' && (
              <ResearchBiographyTab personId={person.id} personName={personName} />
            )}
            {/* Bundle E 2026-05-26: Research log tab. */}
            {activeView === 'research-log' && <ResearchLogSection personId={person.id} />}
          </>
        )}
      </div>
    </div>
  );
}

export function WorkspaceShell(props: WorkspaceShellProps) {
  return (
    <Suspense>
      <ShellInner {...props} />
    </Suspense>
  );
}
