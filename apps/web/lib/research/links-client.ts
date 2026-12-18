'use client';

import { useState, useEffect, useCallback } from 'react';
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load custom links');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { links, canEdit, isLoading, error, refresh };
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
