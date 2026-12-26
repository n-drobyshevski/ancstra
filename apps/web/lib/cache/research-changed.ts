/**
 * Every API write to factsheets, facts, links, hints or threads ends here, so
 * the counts in the sidebar and the dashboard are right on the next page view.
 * (`revalidateTag(tag, 'max')` would show the old number once more.)
 */
import { revalidateTag } from 'next/cache';

const TAGS = ['factsheets', 'factsheets-list', 'factsheet-count', 'factsheet-links', 'inbox-count', 'threads-list', 'research-items'];

export function researchChanged(touched: { factsheets?: Array<string | null | undefined>; thread?: string | null } = {}): void {
  const tags = [
    ...TAGS,
    ...(touched.factsheets ?? []).filter(Boolean).map((id) => `factsheet-${id}`),
    ...(touched.thread ? [`thread:${touched.thread}`] : []),
  ];
  for (const tag of tags) revalidateTag(tag, { expire: 0 });
}
