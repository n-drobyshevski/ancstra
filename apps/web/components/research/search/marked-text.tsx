import { findSurnames } from '@ancstra/research/links';

/** Text with the surnames looked for in bold, whatever their case ending. */
export function MarkedText({ text, surnames }: { text: string; surnames: readonly string[] }) {
  const parts = [];
  let at = 0;
  for (const [start, end] of findSurnames(text, surnames)) {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(<mark key={start} className="bg-transparent font-semibold text-foreground">{text.slice(start, end)}</mark>);
    at = end;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}
