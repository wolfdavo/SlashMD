import {
  $applyNodeReplacement,
  TextNode,
  type EditorConfig,
  type LexicalNode,
  type NodeKey,
  type SerializedTextNode,
  type Spread,
} from 'lexical';

export type SerializedRawMarkdownNode = Spread<{ block: boolean }, SerializedTextNode>;

/**
 * Markdown source that has no visual equivalent in the editor (inline HTML, footnotes, a code
 * block inside a list item, ...). Shown as source and written back exactly as it is, instead of
 * being dropped or escaped. It can be deleted or moved, but not edited character by character.
 */
export class RawMarkdownNode extends TextNode {
  /** Whether the source is a block of its own rather than part of a line of text */
  __block: boolean;

  static getType(): string {
    return 'raw-markdown';
  }

  static clone(node: RawMarkdownNode): RawMarkdownNode {
    return new RawMarkdownNode(node.__text, node.__block, node.__key);
  }

  constructor(text: string, block: boolean, key?: NodeKey) {
    super(text, key);
    this.__block = block;
  }

  createDOM(config: EditorConfig): HTMLElement {
    const dom = super.createDOM(config);
    dom.classList.add('raw-markdown');
    if (this.__block) dom.classList.add('raw-markdown-block');
    return dom;
  }

  static importJSON(serialized: SerializedRawMarkdownNode): RawMarkdownNode {
    return $createRawMarkdownNode(serialized.text, serialized.block);
  }

  exportJSON(): SerializedRawMarkdownNode {
    return { ...super.exportJSON(), type: 'raw-markdown', block: this.isBlock(), version: 1 };
  }

  isBlock(): boolean {
    return this.getLatest().__block;
  }

  canInsertTextBefore(): boolean {
    return false;
  }

  canInsertTextAfter(): boolean {
    return false;
  }
}

export function $createRawMarkdownNode(text: string, block = false): RawMarkdownNode {
  return $applyNodeReplacement(new RawMarkdownNode(text, block).setMode('token'));
}

export function $isRawMarkdownNode(
  node: LexicalNode | null | undefined
): node is RawMarkdownNode {
  return node instanceof RawMarkdownNode;
}
