import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  LineBreakNode,
  ParagraphNode,
  TextNode,
} from 'lexical';
import { $createHeadingNode, $createQuoteNode, HeadingNode, QuoteNode } from '@lexical/rich-text';
import { $createListNode, $createListItemNode, ListNode, ListItemNode } from '@lexical/list';
import { $createCodeNode, CodeNode } from '@lexical/code';
import { $createLinkNode, LinkNode } from '@lexical/link';
import {
  $createHorizontalRuleNode,
  $createImageNode,
  $createCalloutNode,
  $createToggleContainerNode,
  $createToggleTitleNode,
  $createToggleContentNode,
  $createRawMarkdownNode,
  HorizontalRuleNode,
  ImageNode,
  CalloutNode,
  ToggleContainerNode,
  CalloutType,
} from '../editor/nodes';
import { $createTableNode, $createTableRowNode, $createTableCellNode, TableNode, TableRowNode, TableCellNode, TableCellHeaderStates } from '@lexical/table';
import type { BlockContent, Content, DefinitionContent, PhrasingContent, List, ListItem, Table, TableRow, TableCell, Heading, Paragraph, Blockquote, Code, Image, Link, Html } from 'mdast';
import DOMPurify from 'dompurify';
import { isSource } from '../../markdown/parse';
import { registerCodeLanguage, SOURCE_LANGUAGE } from '../editor/codeLanguages';
import { stringifyMarkdown } from '../../markdown/stringify';

type LexicalBlockNode =
  | ParagraphNode
  | HeadingNode
  | QuoteNode
  | ListNode
  | CodeNode
  | HorizontalRuleNode
  | ImageNode
  | CalloutNode
  | ToggleContainerNode
  | TableNode;

type LexicalInlineNode = TextNode | LinkNode | LineBreakNode;

export interface ConvertedBlock {
  node: LexicalBlockNode;
  /** Offsets of the block in the Markdown source */
  start: number;
  end: number;
}

// Convert the top-level blocks of a document to Lexical nodes. Call inside editor.update().
export function convertBlocks(children: Content[]): ConvertedBlock[] {
  return groupToggles(children).map((block) => {
    const isToggle = block.type === 'toggle';
    const first = isToggle ? block.first : block;
    const last = isToggle ? block.last : block;
    return {
      node: isToggle ? convertToggle(block) : convertBlockNode(block),
      start: first.position!.start.offset!,
      end: last.position!.end.offset!,
    };
  });
}

// A <details> block together with the mdast nodes between its tags
interface Toggle {
  type: 'toggle';
  isOpen: boolean;
  summary: string;
  content: Content[];
  first: Content;
  last: Content;
}

const COMPLETE_DETAILS = /^<details(\s+open)?\s*>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*)<\/details>$/i;
const OPENING_DETAILS = /^<details(\s+open)?\s*>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*)$/i;

const countMatches = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;
const detailsDepth = (html: string) =>
  countMatches(html, /<details\b/gi) - countMatches(html, /<\/details>/gi);

// Combine each <details> tag, its content and its closing tag into one block. Anything that
// doesn't have exactly that shape is left alone, and ends up as an editable source block.
function groupToggles(children: Content[]): (Content | Toggle)[] {
  const result: (Content | Toggle)[] = [];

  for (let i = 0; i < children.length; i++) {
    const node = children[i];
    const html = node.type === 'html' ? node.value.trim() : '';
    const depth = detailsDepth(html);
    const match = depth === 0 ? COMPLETE_DETAILS.exec(html) : OPENING_DETAILS.exec(html);

    let closing = i;
    if (match && depth === 1) {
      for (let open = depth; open > 0 && ++closing < children.length; ) {
        const inner = children[closing];
        if (inner.type === 'html') open += detailsDepth(inner.value);
      }
    }
    const last = children[closing];
    const isClosed =
      closing === i || (last?.type === 'html' && /^<\/details>$/i.test(last.value.trim()));

    if (!match || depth > 1 || !isClosed) {
      result.push(node);
      continue;
    }

    const content = children.slice(i + 1, closing);
    if (match[3].trim()) content.unshift({ type: 'html', value: match[3].trim() });
    result.push({
      type: 'toggle',
      isOpen: match[1] !== undefined,
      summary: match[2].trim(),
      content,
      first: node,
      last,
    });
    i = closing;
  }

  return result;
}

// Markdown source of a node, for content that is shown as source
function sourceOf(node: Content): string {
  return stringifyMarkdown({ type: 'root', children: [node] }).replace(/\n$/, '');
}

// A block of Markdown source, for blocks that have no visual equivalent in the editor
export function createSourceBlock(source: string): CodeNode {
  const code = $createCodeNode(registerCodeLanguage(SOURCE_LANGUAGE));
  code.append($createTextNode(source));
  return code;
}

function convertBlockNode(node: Content): LexicalBlockNode {
  switch (node.type) {
    case 'paragraph':
      return convertParagraph(node);
    case 'heading':
      return convertHeading(node);
    case 'blockquote':
      return convertBlockquote(node);
    case 'list':
      return convertList(node);
    case 'code':
      return convertCode(node);
    case 'thematicBreak':
      return convertThematicBreak();
    case 'table':
      return convertTable(node);
    case 'html':
      return convertHtml(node);
    default:
      // Link definitions, footnotes, ...
      return createSourceBlock(sourceOf(node));
  }
}

function convertParagraph(node: Paragraph): ParagraphNode | ImageNode {
  // Check if this is just an image - return ImageNode directly
  if (
    node.children.length === 1 &&
    node.children[0].type === 'image'
  ) {
    const img = node.children[0] as Image;
    return $createImageNode(img.url, img.alt || '', img.title ?? undefined);
  }

  const paragraph = $createParagraphNode();

  for (const child of node.children) {
    const nodes = convertInlineNode(child);
    for (const n of nodes) {
      paragraph.append(n);
    }
  }

  return paragraph;
}

function convertHeading(node: Heading): HeadingNode {
  const tag = `h${node.depth}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
  const heading = $createHeadingNode(tag);

  for (const child of node.children) {
    const nodes = convertInlineNode(child);
    for (const n of nodes) {
      heading.append(n);
    }
  }

  return heading;
}

function convertBlockquote(node: Blockquote): LexicalBlockNode {
  // Check if this is a callout (admonition)
  if (node.children.length > 0) {
    const firstChild = node.children[0];
    if (firstChild.type === 'paragraph' && firstChild.children.length > 0) {
      const firstText = firstChild.children[0];
      if (firstText.type === 'text') {
        const calloutMatch = firstText.value.match(/^\[!(NOTE|TIP|WARNING|IMPORTANT|CAUTION)\]/i);
        if (calloutMatch) {
          const calloutType = calloutMatch[1].toLowerCase() as CalloutType;
          const restOfText = firstText.value.slice(calloutMatch[0].length).trimStart();

          // Create callout node without initial content
          const callout = $createCalloutNode(calloutType);

          // Create a paragraph for the first line's remaining text and rest of first paragraph
          const firstParagraph = $createParagraphNode();

          if (restOfText) {
            firstParagraph.append($createTextNode(restOfText));
          }

          // Add remaining inline content from the first paragraph
          for (let j = 1; j < firstChild.children.length; j++) {
            const inlineNodes = convertInlineNode(firstChild.children[j]);
            for (const n of inlineNodes) {
              firstParagraph.append(n);
            }
          }

          // Only add the paragraph if it has content
          if (firstParagraph.getTextContent() || firstChild.children.length > 1) {
            callout.append(firstParagraph);
          }

          // Convert remaining children (additional paragraphs, lists, etc.)
          for (let i = 1; i < node.children.length; i++) {
            const child = node.children[i];
            if (child.type === 'paragraph') {
              const p = $createParagraphNode();
              for (const inlineChild of child.children) {
                const nodes = convertInlineNode(inlineChild);
                for (const n of nodes) {
                  p.append(n);
                }
              }
              callout.append(p);
            } else {
              callout.append(
                $createParagraphNode().append($createRawMarkdownNode(sourceOf(child), true))
              );
            }
          }

          // Ensure callout has at least one paragraph
          if (callout.getChildrenSize() === 0) {
            callout.append($createParagraphNode());
          }

          return callout;
        }
      }
    }
  }

  // Regular blockquote
  return $createQuoteNode().append(...convertNestedBlocks(node.children));
}

// Quotes and list items hold inline content only, so their paragraphs are separated by an empty
// line, and other blocks inside them are kept as source.
function convertNestedBlocks(
  blocks: (BlockContent | DefinitionContent)[]
): (LexicalInlineNode | ListNode)[] {
  const result: (LexicalInlineNode | ListNode)[] = [];
  let previous: string | undefined;

  for (const block of blocks) {
    if (block.type === 'paragraph') {
      if (previous === 'paragraph') result.push($createLineBreakNode(), $createLineBreakNode());
      result.push(...block.children.flatMap((child) => convertInlineNode(child)));
    } else {
      result.push($createRawMarkdownNode(sourceOf(block), true));
    }
    previous = block.type;
  }

  return result;
}

function convertList(node: List): ListNode {
  // Lexical only keeps checkboxes in "check" lists, where every item has one
  const isCheckList = !node.ordered && node.children.every((item) => typeof item.checked === 'boolean');
  const list = $createListNode(
    isCheckList ? 'check' : node.ordered ? 'number' : 'bullet',
    node.start ?? 1
  );

  for (const item of node.children) {
    list.append(...convertListItem(item, isCheckList));
  }

  return list;
}

function convertListItem(node: ListItem, isCheckList: boolean): ListItemNode[] {
  const listItem = $createListItemNode(isCheckList ? node.checked === true : undefined);

  if (!isCheckList && typeof node.checked === 'boolean') {
    listItem.append($createRawMarkdownNode(node.checked ? '[x]' : '[ ]'), $createTextNode(' '));
  }

  // Lexical expects nested lists in an item of their own, following the item they belong to. It
  // shows no bullet or checkbox on an item that contains a list.
  const nestedStart = node.children.findIndex((child) => child.type === 'list');
  const nested = nestedStart === -1 ? [] : node.children.slice(nestedStart);
  if (nestedStart > 0 && nested.every((child) => child.type === 'list')) {
    listItem.append(...convertNestedBlocks(node.children.slice(0, nestedStart)));
    return [listItem, $createListItemNode().append(...nested.map(convertList))];
  }

  // Otherwise there is content after a nested list, which only fits in the item itself
  let blocks: ListItem['children'] = [];
  for (const child of node.children) {
    if (child.type === 'list') {
      listItem.append(...convertNestedBlocks(blocks), convertList(child));
      blocks = [];
    } else {
      blocks.push(child);
    }
  }
  listItem.append(...convertNestedBlocks(blocks));

  return [listItem];
}

function convertCode(node: Code): CodeNode {
  const info = [node.lang, node.meta].filter(Boolean).join(' ');
  const code = $createCodeNode(info ? registerCodeLanguage(info) : undefined);
  code.append($createTextNode(node.value));
  return code;
}

function convertThematicBreak(): HorizontalRuleNode {
  return $createHorizontalRuleNode();
}

function convertTable(node: Table): TableNode {
  const table = $createTableNode();

  for (let i = 0; i < node.children.length; i++) {
    const row = node.children[i];
    const isHeader = i === 0;
    const tableRow = convertTableRow(row, isHeader, node.align);
    table.append(tableRow);
  }

  return table;
}

function convertTableRow(
  node: TableRow,
  isHeader: boolean,
  alignments: Table['align']
): TableRowNode {
  const row = $createTableRowNode();

  for (let i = 0; i < node.children.length; i++) {
    const cell = node.children[i];
    const align = alignments?.[i] || null;
    const tableCell = convertTableCell(cell, isHeader, align);
    row.append(tableCell);
  }

  return row;
}

function convertTableCell(
  node: TableCell,
  isHeader: boolean,
  align: 'left' | 'right' | 'center' | null
): TableCellNode {
  const cell = $createTableCellNode(isHeader ? TableCellHeaderStates.ROW : TableCellHeaderStates.NO_STATUS);

  if (align) cell.setFormat(align);

  const paragraph = $createParagraphNode();
  for (const child of node.children) {
    const nodes = convertInlineNode(child);
    for (const n of nodes) {
      paragraph.append(n);
    }
  }
  cell.append(paragraph);

  return cell;
}

/**
 * SECURITY: Safely parse HTML content using DOMPurify
 * Only allows specific safe tags and attributes
 */
function convertHtml(node: Html): LexicalBlockNode {
  if (isSource(node)) return createSourceBlock(node.value);

  const html = node.value.trim();

  // Toggle/details blocks are handled by groupToggles
  // This function only handles remaining HTML

  // SECURITY: Sanitize HTML using DOMPurify with strict allowlist
  const sanitized = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['img', 'br', 'hr'],
    ALLOWED_ATTR: ['src', 'alt', 'title', 'width', 'height'],
    ALLOW_DATA_ATTR: false,
    RETURN_DOM: false,
    RETURN_DOM_FRAGMENT: false,
  });

  // If sanitization removed everything, treat as unknown HTML
  if (!sanitized.trim()) {
    // For unknown/unsafe HTML, show the source
    return createSourceBlock(node.value);
  }

  // Parse sanitized HTML with proper DOM parser
  const parser = new DOMParser();
  const doc = parser.parseFromString(sanitized, 'text/html');

  // Check for img element
  const imgElement = doc.querySelector('img');
  if (imgElement) {
    const src = imgElement.getAttribute('src');
    if (src) {
      const imageNode = $createImageNode(
        src,
        imgElement.getAttribute('alt') || '',
        imgElement.getAttribute('title') || undefined
      );

      const width = imgElement.getAttribute('width');
      const height = imgElement.getAttribute('height');

      if (width) {
        const widthNum = parseInt(width, 10);
        if (!isNaN(widthNum) && widthNum > 0) {
          imageNode.setWidth(widthNum);
        }
      }
      if (height) {
        const heightNum = parseInt(height, 10);
        if (!isNaN(heightNum) && heightNum > 0) {
          imageNode.setHeight(heightNum);
        }
      }

      return imageNode;
    }
  }

  // Check for hr element
  const hrElement = doc.querySelector('hr');
  if (hrElement) {
    return $createHorizontalRuleNode();
  }

  // For other HTML, show the source
  return createSourceBlock(node.value);
}

// Convert a toggle (from groupToggles) to Lexical nodes
function convertToggle(toggle: Toggle): ToggleContainerNode {
  const container = $createToggleContainerNode(toggle.isOpen);

  // Create title node with the summary text
  const title = $createToggleTitleNode();
  const titleParagraph = $createParagraphNode();
  if (toggle.summary) {
    titleParagraph.append($createTextNode(toggle.summary));
  }
  title.append(titleParagraph);
  container.append(title);

  // Create content node with all the content blocks
  const content = $createToggleContentNode();

  if (toggle.content.length === 0) {
    // Add an empty paragraph if no content
    content.append($createParagraphNode());
  } else {
    // Convert each content node to Lexical nodes
    for (const contentNode of toggle.content) {
      content.append(convertBlockNode(contentNode));
    }
  }

  container.append(content);
  return container;
}

// Lexical's text format flags
const BOLD = 1;
const ITALIC = 1 << 1;
const STRIKETHROUGH = 1 << 2;
const CODE = 1 << 4;

// `format` is the formatting inherited from the nodes around this one
function convertInlineNode(node: PhrasingContent, format = 0): LexicalInlineNode[] {
  const convertChildren = (children: PhrasingContent[], added = 0) =>
    children.flatMap((child) => convertInlineNode(child, format | added));

  switch (node.type) {
    case 'text':
      return [$createTextNode(node.value).setFormat(format)];
    case 'strong':
      return convertChildren(node.children, BOLD);
    case 'emphasis':
      return convertChildren(node.children, ITALIC);
    case 'delete':
      return convertChildren(node.children, STRIKETHROUGH);
    case 'inlineCode':
      return [$createTextNode(node.value).setFormat(format | CODE)];
    case 'link':
      return [convertLink(node, convertChildren(node.children))];
    case 'break':
      return [$createLineBreakNode()];
    default:
      // Images between text, inline HTML, reference links, footnotes, ...
      return [$createRawMarkdownNode(sourceOf(node)).setFormat(format)];
  }
}

function convertLink(node: Link, children: LexicalInlineNode[]): LinkNode {
  return $createLinkNode(node.url, { title: node.title ?? null }).append(...children);
}
