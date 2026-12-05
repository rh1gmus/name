/**
 * The smallest single replacement that turns `prev` into `next`: the text
 * between the common prefix and the common suffix. Applying only this keeps
 * VS Code's undo steps, cursors and decorations in the rest of the file.
 *
 * Offsets never split a "\r\n" pair or a surrogate pair, since VS Code
 * positions cannot point between them.
 */
export function minimalReplace(prev: string, next: string): { start: number; end: number; text: string } | null {
  if (prev === next) return null;
  const max = Math.min(prev.length, next.length);
  let start = 0;
  while (start < max && prev.charCodeAt(start) === next.charCodeAt(start)) start++;
  let endPrev = prev.length;
  let endNext = next.length;
  while (endPrev > start && endNext > start && prev.charCodeAt(endPrev - 1) === next.charCodeAt(endNext - 1)) {
    endPrev--;
    endNext--;
  }
  // Widen to whole "\r\n" pairs and surrogate pairs on both sides.
  while (start > 0 && splitsPair(prev, start)) start--;
  while (endPrev < prev.length && splitsPair(prev, endPrev)) {
    endPrev++;
    endNext++;
  }
  return { start, end: endPrev, text: next.slice(start, endNext) };
}

/** True when offset `i` falls inside "\r\n" or a surrogate pair. */
function splitsPair(s: string, i: number): boolean {
  const before = s.charCodeAt(i - 1);
  const after = s.charCodeAt(i);
  if (before === 13 && after === 10) return true;
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}
