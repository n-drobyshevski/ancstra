'use client';

import { useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useRouter } from '@/i18n/navigation';

/** A refused request. `code` is the reason the API gave, if it gave one; `data` is the whole answer. */
export class ActionError extends Error {
  constructor(public status: number, public code: string | null, public data: unknown = null) {
    super(`Request failed: ${status}`);
  }
}

export async function send<T = unknown>(url: string, body?: unknown, method = 'POST'): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const code = data?.code ?? data?.error;
    throw new ActionError(res.status, typeof code === 'string' ? code : null, data);
  }
  return data as T;
}

/**
 * Run a write and refresh the page's server data. `pending` stays true until
 * the refreshed page is on screen, so a decided item cannot be decided twice.
 * `explain` turns an error code into text; without it a general message shows.
 */
export function useAction() {
  const t = useTranslations('research');
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const run = (
    action: () => Promise<unknown>,
    opts: { onDone?: () => void; explain?: (code: string) => string | undefined; refresh?: boolean } = {},
  ) => startTransition(async () => {
    try {
      await action();
    } catch (err) {
      const refused = err instanceof ActionError ? err : null;
      toast.error((refused?.code && opts.explain?.(refused.code)) || t(refused?.status === 403 ? 'forbidden' : 'failed'));
      // The page may be showing something that has already changed.
      if (refused?.status === 409) startTransition(() => router.refresh());
      return;
    }
    opts.onDone?.();
    // Updates after an await need their own transition to keep `pending` on.
    if (opts.refresh !== false) startTransition(() => router.refresh());
  });

  return { pending, run };
}
