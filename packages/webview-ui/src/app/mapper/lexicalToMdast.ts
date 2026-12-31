import {
  $isDecoratorNode,
  $isElementNode,
  $isLineBreakNode,
  $isTextNode,
  $isParagraphNode,
  LexicalNode,
  ElementNode,
} from 'lexical';
import { $isHeadingNode, $isQuoteNode } from '@lexical/rich-text';
import { $isListNode, $isListItemNode, ListNode, ListItemNode } from '@lexical/list';
import { $isCodeNode, CodeNode } from '@lexical/code';
import { $isLinkNode, LinkNode } from '@lexical/link';
import { $isTableNode, $isTableRowNode, $isTableCellNode, TableNode, TableRowNode, TableCellNode } from '@lexical/table';
import {
  $isHorizontalRuleNode,
  $isImageNode,
  $isCalloutNode,
  $isToggleContainerNode,
  $isToggleTitleNode,
  $isToggleContentNode,
  $isRawMarkdownNode,
  ImageNode,
  CalloutNode,
  ToggleContainerNode,
} from '../editor/nodes';
import { PLAIN_LANGUAGE, SOURCE_LANGUAGE } from '../editor/codeLanguages';
import type {
  BlockContent,
  Content,
  PhrasingContent,
  Paragraph,
  Heading,
  Blockquote,
  List,
  ListItem,
  Code,
  ThematicBreak,
  Table,
  TableRow,
  TableCell,
  Image,
  Link,
  Html,
} from 'mdast';

// Convert a block to mdast. Call inside a read() or update().
export function convertLexicalNode(node: LexicalNode): Content[] {
  if ($isParagraphNode(node)) {
    return [convertParagraphNode(node)];
  }

  if ($isHeadingNode(node)) {
    return [convertHeadingNode(node)];
  }

  if ($isQuoteNode(node)) {
    return [convertQuoteNode(node)];
  }

  if ($isListNode(node)) {
    return [convertListNode(node)];
  }

  if ($isCodeNode(node)) {
    return [convertCodeNode(node)];
  }

  if ($isHorizontalRuleNode(node)) {
    return [convertHorizontalRuleNode()];
  }

  if ($isTableNode(node)) {
    return [convertTableNode(node)];
  }

  if ($isImageNode(node)) {
    return [convertImageNode(node)];
  }

  if ($isCalloutNode(node)) {
    return [convertCalloutNode(node)];
  }

  if ($isToggleContainerNode(node)) {
    return convertToggleContainerNode(node);
  }

  // Fallback: create paragraph
  const paragraph: Paragraph = {
    type: 'paragraph',
    children: [{ type: 'text', value: '' }],
  };
  return [paragraph];
}

function convertParagraphNode(node: ElementNode): Paragraph | Html {
  const [onlyChild, ...others] = node.getChildren();
  if (others.length === 0 && $isRawMarkdownNode(onlyChild) && onlyChild.isBlock()) {
    return { type: 'html', value: onlyChild.getTextContent() };
  }

  const children = convertInlineChildren(node);
  return {
    type: 'paragraph',
    children: children.length > 0 ? children : [{ type: 'text', value: '' }],
  };
}

function convertHeadingNode(node: ElementNode): Heading {
  const tag = (node as unknown as { getTag: () => string }).getTag();
  const depth = parseInt(tag.charAt(1), 10) as 1 | 2 | 3 | 4 | 5 | 6;
  const children = convertInlineChildren(node);

  return {
    type: 'heading',
    depth,
    children: children.length > 0 ? children : [{ type: 'text', value: '' }],
  };
}

function convertQuoteNode(node: ElementNode): Blockquote {
  const children = convertNestedBlocks(node.getChildren());
  return {
    type: 'blockquote',
    children: children.length > 0 ? children : [{ type: 'paragraph', children: [] }],
  };
}

// The inverse of convertNestedBlocks in mdastToLexical: split the content of a quote or list item
// into paragraphs at empty lines, and separate out blocks that are kept as source.
function convertNestedBlocks(nodes: LexicalNode[]): BlockContent[] {
  const result: BlockContent[] = [];
  let line: LexicalNode[] = [];

  const endParagraph = () => {
    while ($isLineBreakNode(line[line.length - 1])) line.pop();
    const children = convertInlineNodes(line);
    if (children.length > 0) result.push({ type: 'paragraph', children });
    line = [];
  };

  nodes.forEach((node, i) => {
    if ($isRawMarkdownNode(node) && node.isBlock()) {
      endParagraph();
      result.push({ type: 'html', value: node.getTextContent() });
    } else if (isBlock(node)) {
      // Not something we put there, but pasting can
      endParagraph();
      result.push(...(convertLexicalNode(node) as BlockContent[]));
    } else if ($isLineBreakNode(node) && $isLineBreakNode(nodes[i + 1])) {
      endParagraph();
    } else if (!$isLineBreakNode(node) || line.length > 0) {
      line.push(node);
    }
  });
  endParagraph();

  return result;
}

function convertListNode(node: ListNode): List {
  const listType = node.getListType();
  const ordered = listType === 'number';
  const children: ListItem[] = [];

  for (const child of node.getChildren()) {
    if (!$isListItemNode(child)) continue;

    // Lexical puts an indented list in an item of its own; in Markdown it belongs to the item above
    const parent = children[children.length - 1];
    const content = child.getChildren();
    if (parent && content.length > 0 && content.every($isListNode)) {
      parent.children.push(...content.map((list) => convertListNode(list as ListNode)));
    } else {
      children.push(convertListItemNode(child, listType === 'check'));
    }
  }

  return {
    type: 'list',
    ordered,
    start: ordered ? node.getStart() : null,
    spread: false,
    children,
  };
}

function convertListItemNode(node: ListItemNode, isCheckList: boolean): ListItem {
  const children: ListItem['children'] = [];
  let inline: LexicalNode[] = [];

  for (const child of node.getChildren()) {
    if ($isListNode(child)) {
      children.push(...convertNestedBlocks(inline), convertListNode(child));
      inline = [];
    } else {
      inline.push(child);
    }
  }
  children.push(...convertNestedBlocks(inline));

  return {
    type: 'listItem',
    // Without blank lines in between, consecutive paragraphs would become one
    spread: children.filter((child) => child.type === 'paragraph').length > 1,
    checked: isCheckList ? node.getChecked() === true : null,
    children: children.length > 0 ? children : [{ type: 'paragraph', children: [{ type: 'text', value: '' }] }],
  };
}

function convertCodeNode(node: CodeNode): Code | Html {
  // Use getTextContent() which handles both TextNode and CodeHighlightNode children
  const value = node.getTextContent();
  const info = node.getLanguage();

  if (info === SOURCE_LANGUAGE) return { type: 'html', value };
  if (!info || info === PLAIN_LANGUAGE) return { type: 'code', value };

  const [, lang, meta] = /^(\S+)\s*([\s\S]*)$/.exec(info) ?? [];
  return { type: 'code', lang, meta: meta || null, value };
}

function convertHorizontalRuleNode(): ThematicBreak {
  return { type: 'thematicBreak' };
}

function convertTableNode(node: TableNode): Table {
  const rows: TableRow[] = [];
  const align: ('left' | 'right' | 'center' | null)[] = [];

  let isFirstRow = true;
  for (const child of node.getChildren()) {
    if ($isTableRowNode(child)) {
      const row = convertTableRowNode(child);
      rows.push(row);

      // Get alignment from first row
      if (isFirstRow) {
        for (const cell of child.getChildren()) {
          const format = $isTableCellNode(cell) ? cell.getFormatType() : '';
          align.push(format === 'left' || format === 'right' || format === 'center' ? format : null);
        }
        isFirstRow = false;
      }
    }
  }

  return {
    type: 'table',
    align,
    children: rows,
  };
}

function convertTableRowNode(node: TableRowNode): TableRow {
  const cells: TableCell[] = [];

  for (const child of node.getChildren()) {
    if ($isTableCellNode(child)) {
      cells.push(convertTableCellNode(child));
    }
  }

  return {
    type: 'tableRow',
    children: cells,
  };
}

// A cell is a single line in Markdown, so what is on lines of its own in the editor is separated
// by <br>
function convertTableCellNode(node: TableCellNode): TableCell {
  const lines = convertToLines(node);
  while (lines.length > 0 && lines[lines.length - 1].length === 0) lines.pop();
  const children = lines.flatMap((line, i) => (i === 0 ? line : [LINE_BREAK, ...line]));

  return {
    type: 'tableCell',
    children: children.length > 0 ? children.map(breaksToHtml) : [{ type: 'text', value: '' }],
  };
}

const LINE_BREAK: Html = { type: 'html', value: '<br>' };

function breaksToHtml(node: PhrasingContent): PhrasingContent {
  if (node.type === 'break') return LINE_BREAK;
  if (!('children' in node)) return node;
  return { ...node, children: node.children.map(breaksToHtml) } as PhrasingContent;
}

/** Reduce a block to lines of inline content, for places that can't hold blocks */
function convertToLines(node: LexicalNode): PhrasingContent[][] {
  if ($isCodeNode(node)) {
    const lines = node.getTextContent().split('\n');
    return lines.map((value) => (value ? [{ type: 'inlineCode', value }] : []));
  }
  if ($isImageNode(node)) return [[convertInlineImage(node)]];
  if (!$isElementNode(node)) return [];

  const lines: PhrasingContent[][] = [];
  let inline: LexicalNode[] = [];
  for (const child of node.getChildren()) {
    if (isBlock(child)) {
      if (inline.length > 0) lines.push(convertInlineNodes(inline));
      inline = [];
      lines.push(...convertToLines(child));
    } else {
      inline.push(child);
    }
  }
  if (inline.length > 0 || lines.length === 0) lines.push(convertInlineNodes(inline));
  return lines;
}

function isBlock(node: LexicalNode): boolean {
  return ($isElementNode(node) || $isDecoratorNode(node)) && !node.isInline();
}

function convertImageNode(node: ImageNode): Paragraph | Html {
  const image = convertInlineImage(node);
  return image.type === 'html' ? image : { type: 'paragraph', children: [image] };
}

function convertInlineImage(node: ImageNode): Image | Html {
  // An image that came from HTML may have more around it than the editor shows
  const source = node.getSource();
  if (source !== undefined) return { type: 'html', value: source };

  const width = node.getWidth();
  const height = node.getHeight();
  const title = node.getTitle();

  // Markdown has no syntax for dimensions
  if (width || height) {
    let html = `<img src="${escapeAttribute(node.getSrc())}" alt="${escapeAttribute(node.getAlt())}"`;
    if (width) html += ` width="${width}"`;
    if (height) html += ` height="${height}"`;
    if (title) html += ` title="${escapeAttribute(title)}"`;
    return { type: 'html', value: `${html}>` };
  }

  return { type: 'image', url: node.getSrc(), alt: node.getAlt(), title };
}

const escapeAttribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

function convertCalloutNode(node: CalloutNode): Blockquote {
  // As HTML, because the brackets would be escaped in text
  const marker: Html = { type: 'html', value: `[!${node.getCalloutType().toUpperCase()}]` };
  const [first, ...rest] = node.getChildren().flatMap(convertLexicalNode);

  // Text goes on the line below the marker. Any other block would become part of that line, so
  // then the marker needs a paragraph of its own.
  const isEmpty = first?.type === 'paragraph' && first.children.every((c) => c.type === 'text' && !c.value);
  const children: Content[] =
    first?.type === 'paragraph' && !isEmpty
      ? [{ type: 'paragraph', children: [marker, { type: 'text', value: '\n' }, ...first.children] }, ...rest]
      : [{ type: 'paragraph', children: [marker] }, ...(first && !isEmpty ? [first] : []), ...rest];

  return { type: 'blockquote', children: children as Blockquote['children'] };
}

function convertToggleContainerNode(node: ToggleContainerNode): Content[] {
  const result: Content[] = [];
  let summaryText = '';
  const contentNodes: Content[] = [];

  // Iterate through children to find title and content
  for (const child of node.getChildren()) {
    if ($isToggleTitleNode(child)) {
      // Extract text from title
      // A blank line would end the HTML block, and break the toggle apart
      summaryText = child.getTextContent().replace(/\s*\n\s*/g, ' ').trim();
    } else if ($isToggleContentNode(child)) {
      // Convert content children to mdast
      for (const contentChild of child.getChildren()) {
        const converted = convertLexicalNode(contentChild);
        contentNodes.push(...converted);
      }
    }
  }

  // Build the opening HTML tag
  const isOpen = node.getOpen();
  result.push({
    type: 'html',
    value: `<details${isOpen ? ' open' : ''}><summary>${summaryText}</summary>`,
  } as Html);

  // Add all the content nodes (they will be serialized as markdown)
  result.push(...contentNodes);

  // Add the closing tag
  result.push({
    type: 'html',
    value: '</details>',
  } as Html);

  return result;
}

function convertInlineChildren(node: ElementNode): PhrasingContent[] {
  return convertInlineNodes(node.getChildren());
}

// Text formats that wrap their content in Markdown. The number is Lexical's format flag.
const WRAPPERS = [
  { flag: 1, type: 'strong' },
  { flag: 1 << 1, type: 'emphasis' },
  { flag: 1 << 2, type: 'delete' },
] as const;
const CODE = 1 << 4;

interface InlinePiece {
  /** Wrapping formats that still have to be applied */
  format: number;
  content: PhrasingContent;
}

function convertInlineNodes(nodes: LexicalNode[]): PhrasingContent[] {
  const pieces: InlinePiece[] = [];

  for (const node of nodes) {
    if ($isRawMarkdownNode(node)) {
      pieces.push({ format: node.getFormat(), content: { type: 'html', value: node.getTextContent() } });
    } else if ($isTextNode(node)) {
      const value = node.getTextContent();
      const format = node.getFormat();
      if (value === '') continue;
      pieces.push({ format, content: { type: format & CODE ? 'inlineCode' : 'text', value } });
    } else if ($isLinkNode(node)) {
      pieces.push({ format: 0, content: convertLinkNode(node) });
    } else if ($isLineBreakNode(node)) {
      pieces.push({ format: 0, content: { type: 'break' } });
    } else {
      // An image, or a block where only inline content is expected
      for (const line of convertToLines(node)) {
        if (pieces.length > 0 && !$isImageNode(node)) pieces.push({ format: 0, content: { type: 'break' } });
        pieces.push(...line.map((content) => ({ format: 0, content })));
      }
    }
  }

  // Spaces at the edges mean nothing in Markdown, and would be written as "&#x20;"
  const first = pieces[0]?.content;
  if (first?.type === 'text') first.value = first.value.trimStart();
  const last = pieces[pieces.length - 1]?.content;
  if (last?.type === 'text') last.value = last.value.trimEnd();

  return wrapFormats(pieces.filter(({ content }) => content.type !== 'text' || content.value !== ''));
}

// Wrap each run of pieces that share a format as a whole. Wrapping them one by one would put
// markers back to back ("**a *****b***"), which doesn't parse.
function wrapFormats(pieces: InlinePiece[]): PhrasingContent[] {
  const result: PhrasingContent[] = [];

  for (let i = 0; i < pieces.length; ) {
    let run = 0;
    let wrapper: (typeof WRAPPERS)[number] | undefined;
    for (const candidate of WRAPPERS) {
      let length = 0;
      while (i + length < pieces.length && pieces[i + length].format & candidate.flag) length++;
      if (length > run) {
        run = length;
        wrapper = candidate;
      }
    }

    if (wrapper) {
      const { flag, type } = wrapper;
      const inner = pieces.slice(i, i + run).map((piece) => ({ ...piece, format: piece.format & ~flag }));
      result.push({ type, children: wrapFormats(inner) });
      i += run;
    } else {
      result.push(pieces[i].content);
      i++;
    }
  }

  return result;
}

function convertLinkNode(node: LinkNode): Link {
  const children = convertInlineChildren(node) as Link['children'];

  return {
    type: 'link',
    url: node.getURL(),
    title: node.getTitle(),
    children: children.length > 0 ? children : [{ type: 'text', value: '' }],
  };
}
