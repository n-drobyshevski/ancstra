'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import type { FactsheetStatus, RelationshipType } from '@ancstra/db';

// ---------------------------------------------------------------------------
// Generic fetch hook helper.
//
// `initialData` lets the caller seed first-render state from a server-rendered
// payload so the hook skips its initial fetch (no waterfall). The hook still
// supports refetch on demand after mutations.
// ---------------------------------------------------------------------------
function useFetchData<T>(url: string | null, initialData?: T | null) {
  const [data, setData] = useState<T | null>(initialData ?? null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  // Track whether the seed has already satisfied the initial render so we
  // don't refetch on first mount when seeded.
  const hasSeed = initialData != null;
  const initialFetchSkipped = useRef(hasSeed);

  const refetch = useCallback(async () => {
    if (!url) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Failed to fetch: ${res.status}`);
      const json = await res.json();
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setIsLoading(false);
    }
  }, [url]);

  useEffect(() => {
    if (initialFetchSkipped.current) {
      // One-time skip: subsequent url changes (e.g. detail switch) still fetch.
      initialFetchSkipped.current = false;
      return;
    }
    refetch();
  }, [refetch]);

  return { data, isLoading, error, refetch };
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Factsheet {
  id: string;
  title: string;
  entityType: 'person' | 'couple' | 'family_unit';
  status: FactsheetStatus;
  notes: string | null;
  promotedPersonId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface FactsheetFact {
  id: string;
  personId: string | null;
  factType: string;
  factValue: string;
  factDateSort: number | null;
  researchItemId: string | null;
  sourceCitationId: string | null;
  /** Verbatim words of the source that state the fact; null on older facts. */
  quote?: string | null;
  factsheetId: string | null;
  accepted: boolean | null;
  confidence: string;
  contested?: boolean;
  extractionMethod: string;
  createdAt: string;
  updatedAt: string;
}

export interface FactsheetLink {
  id: string;
  fromFactsheetId: string;
  toFactsheetId: string;
  relationshipType: RelationshipType;
  sourceFactId: string | null;
  confidence: string;
  sourceHandle: string | null;
  targetHandle: string | null;
  createdAt: string;
}

export interface FactsheetDetail extends Factsheet {
  facts: FactsheetFact[];
  links: FactsheetLink[];
}

export interface DuplicateMatch {
  personId: string;
  givenName: string;
  surname: string;
  score: number;
  matchedFields: string[];
}

export interface FactsheetConflict {
  factType: string;
  facts: Array<{
    id: string;
    factValue: string;
    confidence: string;
    accepted: boolean | null;
    researchItemId: string | null;
  }>;
}

export interface InboxItem {
  id: string;
  title: string;
  url: string | null;
  snippet: string | null;
  status: string;
  discoveryMethod: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// useFactsheets — fetch /api/research/factsheets?personId=...
// ---------------------------------------------------------------------------
export function useFactsheets(personId: string) {
  const { data, isLoading, error, refetch } = useFetchData<{
    factsheets: Factsheet[];
  }>(`/api/research/factsheets?personId=${personId}`);

  return { factsheets: data?.factsheets ?? [], isLoading, error, refetch };
}

// ---------------------------------------------------------------------------
// useFactsheetDetail — fetch /api/research/factsheets/:id
// ---------------------------------------------------------------------------
export function useFactsheetDetail(
  factsheetId: string | null,
  initialDetail?: FactsheetDetail | null,
) {
  // Only honour the seed when its id matches the currently-selected factsheet.
  const seed =
    initialDetail && initialDetail.id === factsheetId ? initialDetail : null;
  const { data, isLoading, error, refetch } = useFetchData<FactsheetDetail>(
    factsheetId ? `/api/research/factsheets/${factsheetId}` : null,
    seed,
  );

  return { detail: data, isLoading, error, refetch };
}

// ---------------------------------------------------------------------------
// useFactsheetConflicts — fetch /api/research/factsheets/:id/conflicts
// ---------------------------------------------------------------------------
export function useFactsheetConflicts(factsheetId: string | null) {
  const { data, isLoading, error, refetch } = useFetchData<{
    conflicts: FactsheetConflict[];
  }>(factsheetId ? `/api/research/factsheets/${factsheetId}/conflicts` : null);

  return { conflicts: data?.conflicts ?? [], isLoading, error, refetch };
}

// ---------------------------------------------------------------------------
// Cluster membership types — mirrored from @ancstra/research ClusterMembership
// and ClusterMember for client-safe consumption.
// ---------------------------------------------------------------------------

export type ClusterMembership =
  | { kind: 'no' }
  | { kind: 'precise'; clusterPromotionId: string }
  | { kind: 'legacy' };

export interface ClusterMemberRow {
  factsheetId: string;
  factsheetTitle: string;
  personId: string;
  personGivenName: string | null;
  personSurname: string | null;
}

export interface ClusterEdgeCount {
  families: number;
  children: number;
}

// ---------------------------------------------------------------------------
// useFactsheetCluster — fetch /api/research/factsheets/:id/cluster
// Only fires for 'promoted' factsheets to avoid unnecessary requests.
// ---------------------------------------------------------------------------
export function useFactsheetCluster(
  factsheetId: string | null,
  status: string | null,
) {
  const enabled = !!factsheetId && status === 'promoted';
  const { data, isLoading, error, refetch } = useFetchData<{
    membership: ClusterMembership;
    members: ClusterMemberRow[];
    edgeCount: ClusterEdgeCount;
  }>(enabled ? `/api/research/factsheets/${factsheetId}/cluster` : null);

  return {
    membership: data?.membership ?? { kind: 'no' as const },
    clusterMembers: data?.members ?? [],
    clusterEdgeCount: data?.edgeCount ?? { families: 0, children: 0 },
    isLoading,
    error,
    refetch,
  };
}

// ---------------------------------------------------------------------------
// useFactsheetDuplicates — fetch /api/research/factsheets/:id/duplicates
// ---------------------------------------------------------------------------
export function useFactsheetDuplicates(factsheetId: string | null, enabled: boolean) {
  const { data, isLoading, error, refetch } = useFetchData<{
    matches: DuplicateMatch[];
  }>(
    factsheetId && enabled
      ? `/api/research/factsheets/${factsheetId}/duplicates`
      : null
  );

  return { matches: data?.matches ?? [], isLoading, error, refetch };
}

// ---------------------------------------------------------------------------
// useAllFactsheets — fetch /api/research/factsheets?include=counts (all persons)
// ---------------------------------------------------------------------------

export interface FactsheetWithCounts extends Factsheet {
  factCount: number;
  linkCount: number;
  conflictCount: number;
  isUnanchored: boolean;
}

export function useAllFactsheets(initialFactsheets?: FactsheetWithCounts[] | null) {
  const seed = initialFactsheets ? { factsheets: initialFactsheets } : null;
  const { data, isLoading, error, refetch } = useFetchData<{
    factsheets: FactsheetWithCounts[];
  }>('/api/research/factsheets?include=counts', seed);
  return { factsheets: data?.factsheets ?? [], isLoading, error, refetch };
}

export function useFactsheetCount() {
  const { factsheets } = useAllFactsheets();
  const count = factsheets.filter(
    (fs) => fs.status === 'draft' || fs.status === 'ready'
  ).length;
  return { count };
}

// ---------------------------------------------------------------------------
// useAllFactsheetLinks — fetch all links for graph view
// ---------------------------------------------------------------------------
export function useAllFactsheetLinks(initialLinks?: FactsheetLink[] | null) {
  const seed = initialLinks ? { links: initialLinks } : null;
  const { data, isLoading, error, refetch } = useFetchData<{
    links: FactsheetLink[];
  }>('/api/research/factsheets/links', seed);

  return { links: data?.links ?? [], isLoading, error, refetch };
}

// ---------------------------------------------------------------------------
// useInbox — fetch /api/research/inbox
// ---------------------------------------------------------------------------
export function useInbox() {
  const { data, isLoading, error, refetch } = useFetchData<{
    items: InboxItem[];
    total: number;
  }>('/api/research/inbox');

  return { items: data?.items ?? [], total: data?.total ?? 0, isLoading, error, refetch };
}

// ---------------------------------------------------------------------------
// useInboxCount — fetch /api/research/inbox?count=true
// ---------------------------------------------------------------------------
export function useInboxCount() {
  const { data, isLoading, refetch } = useFetchData<{
    count: number;
  }>('/api/research/inbox?count=true');

  return { count: data?.count ?? 0, isLoading, refetch };
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export async function createFactsheet(
  input:
    | string
    | {
        title: string;
        entityType?: 'person' | 'couple' | 'family_unit';
        notes?: string;
      },
  entityType: 'person' | 'couple' | 'family_unit' = 'person'
): Promise<Factsheet> {
  const body =
    typeof input === 'string'
      ? { title: input, entityType }
      : {
          title: input.title,
          entityType: input.entityType ?? 'person',
          notes: input.notes,
        };
  const res = await fetch('/api/research/factsheets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Failed to create factsheet: ${res.status}`);
  return res.json();
}

export async function updateFactsheet(
  id: string,
  data: { title?: string; notes?: string; status?: string }
) {
  const res = await fetch(`/api/research/factsheets/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  return res.json();
}

export async function deleteFactsheet(id: string) {
  await fetch(`/api/research/factsheets/${id}`, { method: 'DELETE' });
}

export async function assignFactToFactsheet(factsheetId: string, factId: string) {
  const res = await fetch(`/api/research/factsheets/${factsheetId}/facts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ factId }),
  });
  return res.json();
}

export async function removeFactFromFactsheet(factsheetId: string, factId: string) {
  await fetch(`/api/research/factsheets/${factsheetId}/facts`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ factId }),
  });
}

export async function createFactsheetLink(
  fromId: string,
  toId: string,
  relationshipType: string,
  sourceFactId?: string
) {
  const res = await fetch(`/api/research/factsheets/${fromId}/links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ toFactsheetId: toId, relationshipType, sourceFactId }),
  });
  return res.json();
}

export async function resolveFactsheetConflict(
  factsheetId: string,
  acceptedFactId: string,
  rejectedFactIds: string[]
) {
  const res = await fetch(`/api/research/factsheets/${factsheetId}/conflicts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ acceptedFactId, rejectedFactIds }),
  });
  return res.json();
}

export interface PromoteFactsheetInput {
  mode: 'create' | 'merge';
  mergeTargetPersonId?: string;
  /** Also add the factsheets linked to this one, with their relationships.
   *  Only for mode 'create': a merge concerns one person. */
  cluster?: boolean;
  /** The server refuses a promotion without one. */
  reason: string;
}

export async function promoteFactsheet(factsheetId: string, input: PromoteFactsheetInput) {
  const res = await fetch(`/api/research/factsheets/${factsheetId}/promote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: string; message?: string };
    throw new Error(err.message ?? err.error ?? 'Promotion failed');
  }

  return res.json();
}

export interface FactsheetLinkSuggestion {
  factId: string;
  factType: string;
  factValue: string;
  suggestedFactsheetId: string;
  suggestedFactsheetTitle: string;
  relationshipType: RelationshipType;
}

export async function fetchLinkSuggestions(
  factsheetId: string,
): Promise<{ suggestions: FactsheetLinkSuggestion[] }> {
  const res = await fetch(
    `/api/research/factsheets/${factsheetId}/links?suggest=true`
  );
  return res.json();
}

export async function batchDismiss(factsheetIds: string[]) {
  const res = await fetch('/api/research/factsheets/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'dismiss', factsheetIds }),
  });
  if (!res.ok) throw new Error('Batch dismiss failed');
  return res.json();
}

export async function batchLink(factsheetIds: string[], relationshipType: string) {
  const res = await fetch('/api/research/factsheets/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'link', factsheetIds, relationshipType }),
  });
  if (!res.ok) throw new Error('Batch link failed');
  return res.json();
}
