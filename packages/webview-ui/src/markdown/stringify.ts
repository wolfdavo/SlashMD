import { toMarkdown, type Handle } from 'mdast-util-to-markdown';
import { gfmToMarkdown } from 'mdast-util-gfm';
import type { Root, Text } from 'mdast';
import { splitVerbatim } from './verbatim';

export interface StringifyOptions {
  wrapWidth?: number;
  bulletStyle?: '-' | '*' | '+';
  fenceStyle?: '`' | '~';
}

// Escapes text as usual, except for the parts that have to stay as they are
const text: Handle = (node: Text, _parent, state, info) => {
  const parts = splitVerbatim(node.value);
  return parts
    .map((part, i) => {
      if (i % 2 === 1) return state.stack.includes('tableCell') ? part.replace(/\|/g, '\\|') : part;
      const before = parts[i - 1]?.slice(-1) || info.before;
      const after = parts[i + 1]?.[0] || info.after;
      return part && state.safe(part, { ...info, before, after });
    })
    .join('');
};

export function stringifyMarkdown(root: Root, options: StringifyOptions = {}): string {
  const result = toMarkdown(root, {
    extensions: [gfmToMarkdown()],
    bullet: options.bulletStyle || '-',
    fence: options.fenceStyle || '`',
    listItemIndent: 'one',
    rule: '-',
    handlers: { text },
  });

  return result;
}
