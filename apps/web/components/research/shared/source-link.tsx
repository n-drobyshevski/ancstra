import { textLink } from './person-link';

/** Title of a saved source, opening the page it came from when there is one. */
export function SourceLink({ title, url }: { title: string; url: string | null }) {
  if (!url) return <>{title}</>;
  return <a href={url} target="_blank" rel="noreferrer" className={textLink}>{title}</a>;
}
