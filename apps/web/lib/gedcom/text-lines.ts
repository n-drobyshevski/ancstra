/** Max characters of value text on one physical GEDCOM line before CONC. */
const MAX_LINE_VALUE = 200;

/**
 * Split text into chunks of at most `max` UTF-16 units without cutting a
 * surrogate pair. Prefers to break right after a space (the space stays on the
 * left chunk, so a CONC chunk never starts with whitespace and joining the
 * chunks with '' restores the text exactly). Falls back to a hard split.
 */
function splitForConc(text: string, max: number): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(' ', max - 1) + 1; // break after the space
    if (cut <= 0) cut = max;
    const code = rest.charCodeAt(cut - 1);
    if (cut === max && code >= 0xd800 && code <= 0xdbff) cut -= 1; // keep surrogate pair together
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  chunks.push(rest);
  return chunks;
}

/**
 * GEDCOM lines for a text value: `<level> <tag>` plus `CONT` one level down
 * for each further line. With `conc` (5.5.1) physical lines over 200 chars
 * continue with `CONC`; GEDCOM 7.0 has no CONC, so lines are written whole.
 */
export function textToGedcomLines(level: number, tag: string, text: string, conc: boolean): string[] {
  const out: string[] = [];
  text.replace(/\r\n?/g, '\n').split('\n').forEach((line, i) => {
    const chunks = conc ? splitForConc(line, MAX_LINE_VALUE) : [line];
    chunks.forEach((chunk, j) => {
      const head =
        i === 0 && j === 0 ? `${level} ${tag}` : `${level + 1} ${j === 0 ? 'CONT' : 'CONC'}`;
      out.push(chunk === '' ? head : `${head} ${chunk}`);
    });
  });
  return out;
}
