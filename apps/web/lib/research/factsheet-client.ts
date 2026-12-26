'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import type { FactsheetStatus, RelationshipType } from '@ancstra/db';
import { send } from '@/components/research/shared/use-action';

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

// ---------------------------------------------------------------------------
// useFactsheets — fetch /api/research/factsheets?personId=...
// ---------------------------------------------------------------------------
export function useFactsheets(personId: string) {
  const { data, isLoading, error, refetch } = useFetchData<{
    factsheets: Factsheet[];
  }>(`/api/research/factsheets?personId=${personId}`);

  return { factsheets: data?.factsheets ?? [], loaded: data !== null, isLoading, error, refetch };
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
// Mutations
// ---------------------------------------------------------------------------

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

/** Add a factsheet to the tree as a new person, or its facts to an existing one. Throws `ActionError`. */
export function promoteFactsheet(
  factsheetId: string,
  input: { mergeInto: string } | { withLinked: boolean },
  reason: string,
) {
  return send(`/api/research/factsheets/${factsheetId}/promote`, {
    ...('mergeInto' in input
      ? { mode: 'merge', mergeTargetPersonId: input.mergeInto }
      : { mode: 'create', cluster: input.withLinked }),
    reason,
  });
}
