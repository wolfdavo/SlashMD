interface Change {
  start: number;
  end: number;
  text: string;
}

function findChange(from: string, to: string): Change {
  const shortest = Math.min(from.length, to.length);
  let start = 0;
  while (start < shortest && from[start] === to[start]) start++;
  let same = 0;
  while (same < shortest - start && from[from.length - 1 - same] === to[to.length - 1 - same]) same++;
  return { start, end: from.length - same, text: to.slice(start, to.length - same) };
}

/**
 * Combine what the user typed (`mine`) with a change to the file (`theirs`), both made to `base`.
 * Where they can't be combined the file wins, since what the user typed is a few characters at most.
 */
export function mergeText(base: string, mine: string, theirs: string): string {
  const typed = findChange(base, mine);
  const outside = findChange(base, theirs);
  const apply = (start: number, end: number, text: string) =>
    theirs.slice(0, start) + text + theirs.slice(end);

  if (typed.end <= outside.start) return apply(typed.start, typed.end, typed.text);
  if (outside.end <= typed.start) {
    const shift = theirs.length - base.length;
    return apply(typed.start + shift, typed.end + shift, typed.text);
  }

  // The file changed on both sides of what was typed. If the lines that were typed in are still
  // there, that is where it belongs.
  const lineStart = base.lastIndexOf('\n', typed.start - 1) + 1;
  const nextLine = base.indexOf('\n', typed.end);
  const lineEnd = nextLine === -1 ? base.length : nextLine;
  const lines = `\n${base.slice(lineStart, lineEnd)}\n`;
  const position = `\n${theirs}\n`.indexOf(lines);
  const isUnique = position !== -1 && position === `\n${theirs}\n`.lastIndexOf(lines);
  if (!lines.trim() || !isUnique) return theirs;
  const edited = mine.slice(lineStart, lineEnd + mine.length - base.length);
  return apply(position, position + lineEnd - lineStart, edited);
}
