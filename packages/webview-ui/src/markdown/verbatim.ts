import type { Nodes } from 'mdast';

// LaTeX and [[wikilinks]] are plain text to a CommonMark parser: it drops the backslashes in
// `$a \\ b$`, reads `$x_1 + y_1$` as emphasis, and writing the text back escapes what is left. Other
// tools do give them a meaning, so they stay exactly as they are, both when reading and writing.

// As in Pandoc, `$5 and $10` is not math: there is no space inside the dollar signs of a formula
const DISPLAY_MATH = /\$\$(?:(?!\n[ \t]*\n)(?:\\[^]|[^$\\`]))+?\$\$/;
const INLINE_MATH = /(?<![\\$\w])\$(?![\s$])(?:\\.|[^\\$`\n])+?(?<=\S)\$(?![\w$])/;
const WIKILINK = /\[\[[^[\]\n*`<\\]+\]\]/;
const VERBATIM = new RegExp([DISPLAY_MATH, INLINE_MATH, WIKILINK].map((r) => r.source).join('|'), 'g');

// Unicode noncharacters, which never occur in text, to stand in for characters with a meaning
const SPECIAL = '\\_*~&<';
const STAND_INS = '\uFDD0\uFDD1\uFDD2\uFDD3\uFDD4\uFDD5';

/** Hide the special characters in verbatim text from the parser. Doesn't change any positions. */
export function hideVerbatim(text: string): string {
  if (/[\uFDD0-\uFDD5]/.test(text)) return text;

  return text.replace(VERBATIM, (match: string, offset: number) => {
    const lineStart = text.lastIndexOf('\n', offset) + 1;
    const lineEnd = text.indexOf('\n', offset + match.length);
    const restOfLine =
      text.slice(lineStart, offset) +
      text.slice(offset + match.length, lineEnd === -1 ? undefined : lineEnd);
    const inTable = /(?<!\\)\|/.test(restOfLine);

    return match.replace(/[\\_*~&<]/g, (character: string, i: number) => {
      // In a table, `\|` is needed to keep the cell in one piece
      if (character === '\\' && match[i + 1] === '|' && inTable) return character;
      // At the start of a line, these may be the start of a block instead
      if (character !== '\\' && /\n[ \t>]*$/.test(match.slice(0, i))) return character;
      return STAND_INS[SPECIAL.indexOf(character)];
    });
  });
}

/** Undo hideVerbatim in everything that was parsed */
export function restoreVerbatim(node: Nodes): void {
  const fields = node as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string') {
      fields[key] = value.replace(/[\uFDD0-\uFDD5]/g, (c) => SPECIAL[STAND_INS.indexOf(c)]);
    }
  }
  if ('children' in node) node.children.forEach(restoreVerbatim);
}

/** Split text into parts that need escaping (even indexes) and parts that don't (odd indexes) */
export function splitVerbatim(text: string): string[] {
  return text.split(new RegExp(`(${VERBATIM.source})`));
}
