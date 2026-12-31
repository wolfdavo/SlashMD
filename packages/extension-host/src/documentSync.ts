// Pure helpers for writing webview content back to a TextDocument.
//
// The webview always works with LF text, while the document may use CRLF. Character offsets are
// therefore not comparable between the two, so edits are computed here, against the document's
// current text, and expressed as line/character positions, which do not depend on line endings.

export interface LinePosition {
  line: number;
  character: number;
}

export interface DocumentEdit {
  start: LinePosition;
  end: LinePosition;
  newText: string;
}

export function normalizeEol(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

function positionAt(lfText: string, offset: number): LinePosition {
  let line = 0;
  let lineStart = 0;
  for (let i = lfText.indexOf('\n'); i !== -1 && i < offset; i = lfText.indexOf('\n', i + 1)) {
    line++;
    lineStart = i + 1;
  }
  return { line, character: offset - lineStart };
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/**
 * Smallest single replacement that turns `currentText` into `nextText`, ignoring line-ending
 * differences. Returns null when there is nothing to change.
 */
export function computeDocumentEdit(currentText: string, nextText: string): DocumentEdit | null {
  const current = normalizeEol(currentText);
  const next = normalizeEol(nextText);
  if (current === next) return null;

  const minLength = Math.min(current.length, next.length);

  let prefix = 0;
  while (prefix < minLength && current[prefix] === next[prefix]) prefix++;
  // VS Code moves positions that fall inside a surrogate pair, so never split an emoji
  if (prefix > 0 && isHighSurrogate(current.charCodeAt(prefix - 1))) prefix--;

  let suffix = 0;
  while (
    suffix < minLength - prefix &&
    current[current.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) {
    suffix++;
  }
  if (suffix > 0 && isLowSurrogate(current.charCodeAt(current.length - suffix))) suffix--;

  return {
    start: positionAt(current, prefix),
    end: positionAt(current, current.length - suffix),
    newText: next.slice(prefix, next.length - suffix),
  };
}
