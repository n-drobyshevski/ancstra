import { Fragment, type ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { textLink } from '@/components/research/shared/person-link';

export interface RowContext {
  date: string;
  /** Shown unless the page is already limited to one thread. */
  thread: { id: string; title: string } | null;
}

/** The question a row asks. */
export function Question({ children }: { children: ReactNode }) {
  return <h2 className="text-base font-medium text-pretty">{children}</h2>;
}

/** Where a row comes from: source, confidence, thread, date. */
export function Origin({ parts, context }: { parts?: ReactNode[]; context: RowContext }) {
  const all = [
    ...(parts ?? []),
    context.thread && <Link href={`/research/threads/${context.thread.id}`} className={textLink}>{context.thread.title}</Link>,
    context.date,
  ].filter(Boolean);
  return (
    <p className="mt-1.5 text-xs text-muted-foreground">
      {all.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <span aria-hidden> · </span>}
          {part}
        </Fragment>
      ))}
    </p>
  );
}
