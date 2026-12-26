/** Longest place text the map works with. Longer ones are notes, not places. */
export const MAX_PLACE_TEXT = 300;

/**
 * The form of a place text that two events must share to share a pin: case, ё
 * and spacing don't count. "Minsk" and "Minsk, Belarus" stay different places,
 * because nothing says they are the same until someone puts both on the map.
 */
export function placeKey(text: string): string {
  return text
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/\s+/gu, ' ')
    .replace(/ ?([,;]) ?/g, '$1 ')
    .replace(/^[\s,;.]+|[\s,;.]+$/g, '');
}
