import { $getRoot, $isElementNode, $isTextNode, type LexicalEditor, type NodeKey } from 'lexical';

export interface Match {
  range: Range;
  /** The end of the match in the editor */
  end: { key: NodeKey; offset: number };
}

interface Piece {
  key: NodeKey;
  text: string;
  start: number;
}

function findTextInDOM(element: Node | null): Text | null {
  while (element && element.nodeType !== Node.TEXT_NODE) element = element.firstChild;
  return element as Text | null;
}

/**
 * Find all places where the document contains `query`, ignoring case. A match can run across
 * formatting, such as in "**bold** text", but not across blocks.
 */
export function findMatches(editor: LexicalEditor, query: string): Match[] {
  if (!query.trim()) return [];
  // Not toLowerCase, which can change the length of the text
  const pattern = new RegExp(query.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), 'giu');
  const matches: Match[] = [];

  const searchBlock = (pieces: Piece[]) => {
    const text = pieces.map((piece) => piece.text).join('');
    let index = 0;
    for (const { 0: found, index: from } of text.matchAll(pattern)) {
      const to = from + found.length;
      while (from >= pieces[index].start + pieces[index].text.length) index++;
      const first = pieces[index];
      let last = first;
      for (let i = index; i < pieces.length && pieces[i].start < to; i++) last = pieces[i];

      const startText = findTextInDOM(editor.getElementByKey(first.key));
      const endText = findTextInDOM(editor.getElementByKey(last.key));
      const end = to - last.start;
      if (!startText || !endText || startText.length < from - first.start || endText.length < end) continue;
      const range = document.createRange();
      range.setStart(startText, from - first.start);
      range.setEnd(endText, end);
      matches.push({ range, end: { key: last.key, offset: end } });
    }
  };

  editor.getEditorState().read(() => {
    let pieces: Piece[] = [];
    let length = 0;
    const finishBlock = () => {
      if (pieces.length > 0) searchBlock(pieces);
      pieces = [];
      length = 0;
    };
    const visit = (parent: ReturnType<typeof $getRoot>) => {
      for (const child of parent.getChildren()) {
        if ($isTextNode(child)) {
          const text = child.getTextContent();
          if (text) pieces.push({ key: child.getKey(), text, start: length });
          length += text.length;
        } else if ($isElementNode(child) && child.isInline()) {
          visit(child as typeof parent);
        } else {
          finishBlock();
          if ($isElementNode(child)) visit(child as typeof parent);
          finishBlock();
        }
      }
    };
    visit($getRoot());
    finishBlock();
  });

  return matches;
}
