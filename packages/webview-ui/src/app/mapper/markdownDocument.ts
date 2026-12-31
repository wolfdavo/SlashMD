import { $createParagraphNode, $getRoot, type LexicalEditor, type NodeKey } from 'lexical';
import type { Content } from 'mdast';
import { parseMarkdown } from '../../markdown/parse';
import { stringifyMarkdown } from '../../markdown/stringify';
import { convertLexicalNode } from './lexicalToMdast';
import { convertBlocks, createSourceBlock } from './mdastToLexical';

// Loading and saving the whole document.
//
// Turning Markdown into editor nodes and back normalizes it: list markers, spacing, table padding
// and so on. Doing that to the whole file on every keystroke rewrites content the user never
// touched, and loses whatever the editor can't represent. So we remember the source of each
// top-level block, and as long as a block still says what it said when it was loaded, saving
// writes that source back byte for byte.

interface SourceBlock {
  index: number;
  source: string;
  /** What the unmodified block looks like when converted back to Markdown */
  rendered: string;
}

interface SourceMap {
  blocks: Map<NodeKey, SourceBlock>;
  /** gaps[i] is the text before block i; the last entry is the text after the last block */
  gaps: string[];
}

const sourceMaps = new WeakMap<LexicalEditor, SourceMap>();

const FRONTMATTER = /^---[ \t]*\n(?:#.*\n)*[^\s:#][^:\n]*:(?:[ \t].*)?\n(?:[\s\S]*?\n)?---[ \t]*(?=\n|$)/;

function render(blocks: Content[]): string {
  return stringifyMarkdown({ type: 'root', children: blocks }).replace(/\n$/, '');
}

/** Replace the editor's content with `text`, which must use LF line endings. */
export function loadMarkdown(editor: LexicalEditor, text: string): void {
  const spans: { key: NodeKey; start: number; end: number }[] = [];
  const frontmatter = FRONTMATTER.exec(text)?.[0] ?? '';

  editor.update(
    () => {
      const lexicalRoot = $getRoot();
      lexicalRoot.clear();

      if (frontmatter) {
        const node = createSourceBlock(frontmatter);
        lexicalRoot.append(node);
        spans.push({ key: node.getKey(), start: 0, end: frontmatter.length });
      }

      // Blank out the frontmatter rather than cutting it off, so that positions stay valid
      const body = frontmatter.replace(/[^\n]/g, ' ') + text.slice(frontmatter.length);
      for (const { node, start, end } of convertBlocks(parseMarkdown(body).root.children)) {
        lexicalRoot.append(node);
        spans.push({ key: node.getKey(), start, end });
      }

      if (lexicalRoot.isEmpty()) lexicalRoot.append($createParagraphNode());
    },
    { discrete: true }
  );

  const blocks: SourceMap['blocks'] = new Map();
  const gaps: string[] = [];
  let position = 0;
  editor.getEditorState().read(() => {
    const nodes = new Map($getRoot().getChildren().map((node) => [node.getKey(), node]));
    spans.forEach(({ key, start, end }, index) => {
      gaps.push(text.slice(position, start));
      position = end;
      const node = nodes.get(key);
      if (node) {
        blocks.set(key, {
          index,
          source: text.slice(start, end),
          rendered: render(convertLexicalNode(node)),
        });
      }
    });
  });
  gaps.push(text.slice(position));
  sourceMaps.set(editor, { blocks, gaps });
}

/** The editor's content as Markdown, with LF line endings. */
export function exportMarkdown(editor: LexicalEditor): string {
  const { blocks, gaps } = sourceMaps.get(editor) ?? { blocks: new Map(), gaps: [''] };

  // Neighbouring blocks without a source are rendered together, because Markdown sometimes needs
  // to separate them (e.g. two lists in a row)
  type Part = { original: SourceBlock } | { original: null; content: Content[] };
  const parts: Part[] = [];
  editor.getEditorState().read(() => {
    const nodes = $getRoot().getChildren();
    nodes.forEach((node, i) => {
      const content = convertLexicalNode(node);
      const original = blocks.get(node.getKey());
      const last = parts[parts.length - 1];
      // Code and HTML at the end of a file may be unclosed, and would swallow what follows
      const mayBeUnclosed =
        original?.index === gaps.length - 2 &&
        i < nodes.length - 1 &&
        (content[0].type === 'code' || content[0].type === 'html');
      if (original && !mayBeUnclosed && render(content) === original.rendered) {
        parts.push({ original });
      } else if (last && !last.original) {
        last.content.push(...content);
      } else {
        parts.push({ original: null, content });
      }
    });
  });

  let result = '';
  let previous: SourceBlock | null | undefined;
  for (const part of parts) {
    const { original } = part;
    if (previous === undefined) {
      if (original?.index === 0) result += gaps[0];
    } else if (previous && original?.index === previous.index + 1) {
      result += gaps[original.index];
    } else {
      result += '\n\n';
    }
    result += original ? original.source : render(part.content);
    previous = original;
  }

  if (previous && previous.index === gaps.length - 2) return result + gaps[gaps.length - 1];
  return result === '' || result.endsWith('\n') ? result : result + '\n';
}
