import {
  DecoratorNode,
  DOMConversionMap,
  DOMExportOutput,
  LexicalNode,
  NodeKey,
  SerializedLexicalNode,
  Spread,
} from 'lexical';
import { createElement } from 'react';
import { ImageComponent } from './ImageComponent';

export type SerializedImageNode = Spread<
  {
    src: string;
    alt: string;
    title?: string;
    width?: number;
    height?: number;
    source?: string;
  },
  SerializedLexicalNode
>;

// The first <img> tag, and an attribute in it. Quoted values may contain anything, even ">".
const IMG_TAG = /<img\b(?:"[^"]*"|'[^']*'|[^'">])*>/i;
const ATTRIBUTE = /\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;

export class ImageNode extends DecoratorNode<JSX.Element> {
  __src: string; // Relative path for markdown (e.g., "assets/image.png")
  __alt: string;
  __title: string | undefined;
  __displaySrc: string | undefined; // Webview URI for display
  __width: number | undefined;
  __height: number | undefined;
  /** The HTML that the image came from, which can hold more than the image itself */
  __source: string | undefined;

  static getType(): string {
    return 'image';
  }

  static clone(node: ImageNode): ImageNode {
    const cloned = new ImageNode(node.__src, node.__alt, node.__title, node.__key);
    cloned.__displaySrc = node.__displaySrc;
    cloned.__width = node.__width;
    cloned.__height = node.__height;
    cloned.__source = node.__source;
    return cloned;
  }

  constructor(src: string, alt: string, title?: string, key?: NodeKey) {
    super(key);
    this.__src = src;
    this.__alt = alt;
    this.__title = title;
    this.__displaySrc = undefined;
    this.__width = undefined;
    this.__height = undefined;
    this.__source = undefined;
  }

  getSrc(): string {
    return this.__src;
  }

  getAlt(): string {
    return this.__alt;
  }

  getTitle(): string | undefined {
    return this.__title;
  }

  setSrc(src: string): void {
    const writable = this.getWritable();
    writable.__src = src;
    writable.updateSource('src', src);
  }

  setAlt(alt: string): void {
    const writable = this.getWritable();
    writable.__alt = alt;
    writable.updateSource('alt', alt);
  }

  setTitle(title: string | undefined): void {
    const writable = this.getWritable();
    writable.__title = title;
    writable.updateSource('title', title);
  }

  getDisplaySrc(): string {
    // Return displaySrc if set, otherwise fall back to src (for URLs)
    return this.__displaySrc || this.__src;
  }

  setDisplaySrc(displaySrc: string | undefined): void {
    const writable = this.getWritable();
    writable.__displaySrc = displaySrc;
  }

  getWidth(): number | undefined {
    return this.__width;
  }

  setWidth(width: number | undefined): void {
    const writable = this.getWritable();
    writable.__width = width;
    writable.updateSource('width', width?.toString());
  }

  getHeight(): number | undefined {
    return this.__height;
  }

  setHeight(height: number | undefined): void {
    const writable = this.getWritable();
    writable.__height = height;
    writable.updateSource('height', height?.toString());
  }

  getSource(): string | undefined {
    return this.getLatest().__source;
  }

  setSource(source: string | undefined): this {
    const writable = this.getWritable();
    writable.__source = source;
    return writable;
  }

  // Change an attribute of the image in its HTML, leaving everything else as it is
  private updateSource(name: string, value: string | undefined): void {
    this.__source = this.__source?.replace(IMG_TAG, (tag) => {
      const without = tag.replace(ATTRIBUTE, (attribute, attributeName: string) =>
        attributeName.toLowerCase() === name ? '' : attribute
      );
      if (value === undefined) return without;
      const escaped = value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
      return without.replace(/\s*\/?>$/, (end) => ` ${name}="${escaped}"${end}`);
    });
  }

  createDOM(): HTMLElement {
    const element = document.createElement('figure');
    element.className = 'image-block';
    return element;
  }

  updateDOM(): boolean {
    return false;
  }

  static importDOM(): DOMConversionMap | null {
    return {
      img: () => ({
        conversion: (domNode: HTMLElement) => {
          const img = domNode as HTMLImageElement;
          const src = img.getAttribute('src') || '';
          const alt = img.getAttribute('alt') || '';
          const title = img.getAttribute('title') || undefined;
          const widthAttr = img.getAttribute('width');
          const heightAttr = img.getAttribute('height');

          const node = new ImageNode(src, alt, title);
          if (widthAttr) {
            node.__width = parseInt(widthAttr, 10);
          }
          if (heightAttr) {
            node.__height = parseInt(heightAttr, 10);
          }
          return { node };
        },
        priority: 0,
      }),
    };
  }

  exportDOM(): DOMExportOutput {
    const figure = document.createElement('figure');
    figure.className = 'image-block';

    const img = document.createElement('img');
    img.src = this.__src;
    img.alt = this.__alt;
    if (this.__title) {
      img.title = this.__title;
    }
    if (this.__width) {
      img.width = this.__width;
    }
    if (this.__height) {
      img.height = this.__height;
    }
    figure.appendChild(img);

    return { element: figure };
  }

  static importJSON(serializedNode: SerializedImageNode): ImageNode {
    const node = new ImageNode(
      serializedNode.src,
      serializedNode.alt,
      serializedNode.title
    );
    if (serializedNode.width) {
      node.__width = serializedNode.width;
    }
    if (serializedNode.height) {
      node.__height = serializedNode.height;
    }
    node.__source = serializedNode.source;
    return node;
  }

  exportJSON(): SerializedImageNode {
    return {
      type: 'image',
      src: this.__src,
      alt: this.__alt,
      title: this.__title,
      width: this.__width,
      height: this.__height,
      source: this.__source,
      version: 1,
    };
  }

  decorate(): JSX.Element {
    return createElement(ImageComponent, {
      src: this.getDisplaySrc(),
      alt: this.__alt,
      title: this.__title,
      width: this.__width,
      height: this.__height,
      nodeKey: this.__key,
    });
  }

  isInline(): boolean {
    return false;
  }
}

export function $createImageNode(
  src: string,
  alt: string,
  title?: string,
  displaySrc?: string
): ImageNode {
  const node = new ImageNode(src, alt, title);
  if (displaySrc) {
    node.__displaySrc = displaySrc;
  }
  return node;
}

export function $isImageNode(node: LexicalNode | null | undefined): node is ImageNode {
  return node instanceof ImageNode;
}
