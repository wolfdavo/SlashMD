import {
  $createParagraphNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isParagraphNode,
  $isRangeSelection,
  $setSelection,
  type BaseSelection,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type PointType,
  type TextNode,
} from 'lexical';
import { $isCodeNode } from '@lexical/code';
import type { Content } from 'mdast';
import { parseMarkdown } from '../../markdown/parse';
import { stringifyMarkdown } from '../../markdown/stringify';
import { $isToggleContainerNode } from '../editor/nodes';
import { convertLexicalNode } from './lexicalToMdast';
import { convertBlocks, createSourceBlock, type ConvertedBlock } from './mdastToLexical';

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

/**
 * Load `text`, which must use LF line endings, into the editor. Blocks that stay the same are left
 * alone, so that the caret doesn't move when the file changes elsewhere.
 */
export function loadMarkdown(editor: LexicalEditor, text: string): void {
  const spans: { key: NodeKey; start: number; end: number }[] = [];
  const frontmatter = FRONTMATTER.exec(text)?.[0] ?? '';
  let selection: BaseSelection | null = null;

  editor.update(
    () => {
      const loaded: ConvertedBlock[] = [];
      if (frontmatter) {
        loaded.push({ node: createSourceBlock(frontmatter), start: 0, end: frontmatter.length });
      }
      // Blank out the frontmatter rather than cutting it off, so that positions stay valid
      const body = frontmatter.replace(/[^\n]/g, ' ') + text.slice(frontmatter.length);
      loaded.push(...convertBlocks(parseMarkdown(body).root.children));

      const nodes = $replaceBlocks(loaded.map(({ node }) => node));
      loaded.forEach(({ start, end }, i) => spans.push({ key: nodes[i].getKey(), start, end }));
      selection = $getSelection()?.clone() ?? null;
    },
    { discrete: true, tag: 'skip-scroll-into-view' }
  );
  restoreSelection(editor, selection);

  const blocks: SourceMap['blocks'] = new Map();
  const gaps: string[] = [];
  let position = 0;
  editor.getEditorState().read(() => {
    const nodes = new Map($getRoot().getChildren().map((node) => [node.getKey(), node]));
    spans.forEach(({ key, start: nodeStart, end }, index) => {
      // Indentation belongs to the block. Without it, the first item of an indented list would no
      // longer line up with the others.
      const indentation = /[ \t]*$/.exec(text.slice(position, nodeStart))![0];
      const start = nodeStart - indentation.length;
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

// Highlighting a new code block moves the caret into it, even if it was somewhere else
function restoreSelection(editor: LexicalEditor, selection: BaseSelection | null): void {
  editor.update(
    () => {
      if (!$isRangeSelection(selection) || selection.is($getSelection())) return;
      const isValid = [selection.anchor, selection.focus].every(({ key }) => {
        const node = $getNodeByKey(key);
        return node?.isAttached() && !$isCodeNode(node) && !$isCodeNode(node.getParent());
      });
      if (isValid) $setSelection(selection.clone());
    },
    { discrete: true, tag: 'skip-scroll-into-view' }
  );
}

// Make `next` the content of the document, keeping the current nodes at the start and the end that
// say the same. Returns the nodes that are in the document for each of `next`.
function $replaceBlocks(next: LexicalNode[]): LexicalNode[] {
  const root = $getRoot();
  const selection = $getSelection();
  const caret = $isRangeSelection(selection) ? selection.focus : null;
  const caretBlock = caret && caret.key !== 'root' ? caret.getNode().getTopLevelElement() : null;

  // An empty paragraph isn't in the file. Keep it only when the user is about to type in it.
  const isEmpty = (node: LexicalNode) => $isParagraphNode(node) && node.isEmpty();
  for (const node of root.getChildren()) {
    if (isEmpty(node) && (next.length === 0 || !node.is(caretBlock))) node.remove();
  }
  const current = root.getChildren().filter((node) => !isEmpty(node));

  const isSame = (a: LexicalNode, b: LexicalNode) =>
    a.getType() === b.getType() && render(convertLexicalNode(a)) === render(convertLexicalNode(b));
  const shortest = Math.min(current.length, next.length);
  let before = 0;
  while (before < shortest && isSame(current[before], next[before])) before++;
  let after = 0;
  while (
    after < shortest - before &&
    isSame(current[current.length - 1 - after], next[next.length - 1 - after])
  ) {
    after++;
  }

  const removed = current.slice(before, current.length - after);
  const added = next.slice(before, next.length - after);
  const caretIndex = removed.findIndex((node) => node.is(caretBlock));
  const caretOffset = caretIndex === -1 ? 0 : $getTextOffset(removed[caretIndex], caret!);

  const position =
    removed[0]?.getIndexWithinParent() ??
    (before > 0 ? current[before - 1].getIndexWithinParent() + 1 : 0);
  root.splice(position, 0, added);
  removed.forEach((node) => node.remove());
  if (root.isEmpty()) root.append($createParagraphNode());

  if (caretIndex !== -1) {
    const block = added[Math.min(caretIndex, added.length - 1)] ?? root.getChildAtIndex(position);
    $selectTextOffset(block ?? root.getLastChildOrThrow(), caretOffset);
  }

  return [...current.slice(0, before), ...added, ...current.slice(current.length - after)];
}

/** How much of the text in `block` comes before `point` */
function $getTextOffset(block: LexicalNode, point: PointType): number {
  const node = point.getNode();
  let offset = 0;
  for (const text of $isElementNode(block) ? block.getAllTextNodes() : []) {
    if (text.is(node)) return offset + point.offset;
    if (point.type === 'element' && !text.isBefore(node)) {
      const child = (node as ElementNode).getChildAtIndex(point.offset);
      if (!node.isParentOf(text) || (child && !text.isBefore(child))) return offset;
    }
    offset += text.getTextContentSize();
  }
  return offset;
}

function $selectTextOffset(block: LexicalNode, offset: number): void {
  let last: TextNode | undefined;
  for (const text of $isElementNode(block) ? block.getAllTextNodes() : []) {
    const size = text.getTextContentSize();
    if (offset <= size) {
      text.select(offset, offset);
      return;
    }
    offset -= size;
    last = text;
  }
  if (last) last.select();
  else if ($isElementNode(block)) block.selectEnd();
  else block.selectNext(0, 0);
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
      // Code and HTML at the end of a file may be unclosed, and would swallow what follows.
      // A toggle is always closed.
      const mayBeUnclosed =
        original?.index === gaps.length - 2 &&
        i < nodes.length - 1 &&
        !$isToggleContainerNode(node) &&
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
