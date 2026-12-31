import { describe, expect, it } from 'vitest';
import { computeDocumentEdit, normalizeEol, type LinePosition } from '../src/documentSync';

/** Applies the edit the way VS Code does: by line and character, converting inserted newlines. */
function applyTo(text: string, eol: string, next: string): string {
  const edit = computeDocumentEdit(text, next);
  if (!edit) return text;
  const lines = text.split(eol);
  const offsetAt = ({ line, character }: LinePosition) => {
    expect(line).toBeLessThan(lines.length);
    expect(character).toBeLessThanOrEqual(lines[line].length);
    return lines.slice(0, line).reduce((sum, l) => sum + l.length + eol.length, 0) + character;
  };
  return (
    text.slice(0, offsetAt(edit.start)) +
    edit.newText.replace(/\n/g, eol) +
    text.slice(offsetAt(edit.end))
  );
}

describe.each([
  ['LF', '\n'],
  ['CRLF', '\r\n'],
])('computeDocumentEdit on a %s document', (_name, eol) => {
  it('keeps the document equal to the webview text across a series of edits (#4)', () => {
    const typed = ' very long string of code';
    let document = '## header\n\n```\ncode\n```\n\nafter\n'.replace(/\n/g, eol);
    for (let i = 1; i <= typed.length; i++) {
      const next = `## header\n\n\`\`\`\ncode${typed.slice(0, i)}\n\`\`\`\n\nafter\n`;
      document = applyTo(document, eol, next);
      expect(document).toBe(next.replace(/\n/g, eol));
    }
  });

  it('keeps list items on separate lines (#7)', () => {
    let document = '';
    const items = ['- Point 1', '- Point 2', '  - Bullet 1', '  - Bullet 2', '- Point 3'];
    for (let i = 1; i <= items.length; i++) {
      const next = items.slice(0, i).join('\n') + '\n';
      document = applyTo(document, eol, next);
      expect(document).toBe(next.replace(/\n/g, eol));
    }
  });

  it('reaches the target for arbitrary changes', () => {
    let seed = 1;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const alphabet = ['a', 'b', '\n', '\n\n', '😀', '😁', ' '];
    const text = () => Array.from({ length: random(12) }, () => alphabet[random(7)]).join('');
    let document = '';
    for (let i = 0; i < 2000; i++) {
      const next = text();
      document = applyTo(document, eol, next);
      expect(document).toBe(next.replace(/\n/g, eol));
    }
  });
});

describe('computeDocumentEdit', () => {
  it('sees no change when only the line endings differ', () => {
    expect(computeDocumentEdit('a\r\nb\r\n', 'a\nb\n')).toBeNull();
  });

  it('replaces as little as possible', () => {
    expect(computeDocumentEdit('one\r\ntwo\r\nthree', 'one\ntwo!\nthree')).toEqual({
      start: { line: 1, character: 3 },
      end: { line: 1, character: 3 },
      newText: '!',
    });
  });

  it('never splits a surrogate pair', () => {
    expect(computeDocumentEdit('😀', '😁')?.newText).toBe('😁');
  });
});

it('normalizeEol converts every kind of line ending', () => {
  expect(normalizeEol('a\r\nb\rc\nd')).toBe('a\nb\nc\nd');
});
