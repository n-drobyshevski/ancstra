'use client';

import { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import type { ResearchLinkRegion, ResearchLinkCategory } from '@ancstra/research/links';

export interface CustomResearchLink {
  id: string;
  name: string;
  urlTemplate: string;
  region: ResearchLinkRegion;
  category: ResearchLinkCategory;
  notes: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type CustomLinkInput = Pick<CustomResearchLink, 'name' | 'urlTemplate' | 'region' | 'category'> & {
  notes?: string | null;
};

export function useCustomLinks() {
  const [links, setLinks] = useState<CustomResearchLink[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [pins, setPins] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setError(null);
      const res = await fetch('/api/research/links');
      if (!res.ok) throw new Error('Failed to load custom links');
      const data = await res.json();
      setLinks(data.links);
      setCanEdit(Boolean(data.canEdit));
      setPins(Array.isArray(data.pins) ? data.pins : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load custom links');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  /** Optimistic pin/unpin backed by PUT /api/research/links/pins; reverts and toasts on failure. */
  const setPin = useCallback(async (key: string, pinned: boolean) => {
    setPins((prev) => (pinned ? (prev.includes(key) ? prev : [...prev, key]) : prev.filter((k) => k !== key)));
    try {
      await putPin(key, pinned);
    } catch {
      setPins((prev) => (pinned ? prev.filter((k) => k !== key) : prev.includes(key) ? prev : [...prev, key]));
      toast.error("Couldn't save pin");
    }
  }, []);

  return { links, canEdit, pins, setPin, isLoading, error, refresh };
}

async function readError(res: Response): Promise<string> {
  try {
    const data = await res.json();
    const issue = data?.issues?.[0]?.message;
    return issue ?? data?.error ?? 'Request failed';
  } catch {
    return 'Request failed';
  }
}

export async function saveCustomLink(input: CustomLinkInput, id?: string): Promise<CustomResearchLink> {
  const res = await fetch(id ? `/api/research/links/${id}` : '/api/research/links', {
    method: id ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function deleteCustomLink(id: string): Promise<void> {
  const res = await fetch(`/api/research/links/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await readError(res));
}

export async function putPin(key: string, pinned: boolean): Promise<void> {
  const res = await fetch('/api/research/links/pins', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, pinned }),
  });
  if (!res.ok) throw new Error(await readError(res));
}
