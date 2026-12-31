import Prism from 'prismjs';

// Same as src/index.tsx: @lexical/code needs a global Prism
window.Prism = Prism;

// Not implemented by jsdom, but used by Lexical and the editor plugins
Range.prototype.getBoundingClientRect = () => new DOMRect();
Element.prototype.scrollIntoView = () => {};
globalThis.DOMRect ??= class {
  x = 0; y = 0; width = 0; height = 0; top = 0; right = 0; bottom = 0; left = 0;
  toJSON() { return {}; }
} as unknown as typeof DOMRect;
