import { getFormatter } from 'next-intl/server';
import type { InboxItem } from '@ancstra/research';
import { InboxConflict } from './inbox-conflict';
import { InboxFactsheet } from './inbox-factsheet';
import { InboxHint } from './inbox-hint';
import { InboxProposal } from './inbox-proposal';

export async function InboxList({ items, showThread }: { items: InboxItem[]; showThread: boolean }) {
  const format = await getFormatter();
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-card">
      {items.map((item) => {
        const context = {
          date: format.dateTime(new Date(item.updatedAt), { dateStyle: 'medium', timeZone: 'UTC' }),
          thread: showThread && item.threadId && item.threadTitle ? { id: item.threadId, title: item.threadTitle } : null,
        };
        return (
          // `article` lets screen-reader users jump from one decision to the next.
          <li key={item.id}>
            <article className="px-4 py-4">
              {item.type === 'ai_proposal' && <InboxProposal item={item} context={context} />}
              {item.type === 'conflict' && <InboxConflict item={item} context={context} />}
              {item.type === 'hint' && <InboxHint item={item} context={context} />}
              {item.type === 'factsheet_draft' && <InboxFactsheet item={item} context={context} />}
            </article>
          </li>
        );
      })}
    </ul>
  );
}
