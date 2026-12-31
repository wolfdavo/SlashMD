import { CODE, type ElementTransformer } from '@lexical/markdown';
import type { registerCodeHighlighting } from '@lexical/code';
import type Prism from 'prismjs';

type Tokenizer = NonNullable<Parameters<typeof registerCodeHighlighting>[1]>;

// Set up in index.tsx, before @lexical/code is loaded
declare global {
  interface Window {
    Prism: typeof Prism;
  }
}

// Lexical's CodeNode silently drops any language Prism has no grammar for, and its default
// tokenizer then relabels the block as "javascript". Since the language is written back to the
// file, that would turn e.g. ```mermaid into ```javascript. Everything here exists to prevent it.

/** Prism's grammar for unhighlighted text. Stands for "no language" on a code block. */
export const PLAIN_LANGUAGE = 'plain';

/** Marks a code block that holds Markdown source SlashMD can't edit visually, written back as is. */
export const SOURCE_LANGUAGE = 'slashmd-source';

function getGrammar(language: string): Prism.Grammar | undefined {
  const { languages } = window.Prism;
  if (!Object.prototype.hasOwnProperty.call(languages, language)) return undefined;
  // Prism.languages also holds helper functions, such as `extend`
  const grammar: unknown = languages[language];
  return typeof grammar === 'object' && grammar !== null ? (grammar as Prism.Grammar) : undefined;
}

/**
 * Make sure CodeNode will keep `info` as its language. `info` is a fence's full info string, so
 * anything after the language itself (```js title="x") survives too.
 */
export function registerCodeLanguage(info: string): string {
  if (!Object.prototype.hasOwnProperty.call(window.Prism.languages, info)) {
    window.Prism.languages[info] = getGrammar(info.split(/\s/, 1)[0]) ?? {};
  }
  return info;
}

/** Highlights unknown languages as plain text instead of as JavaScript. */
export const codeTokenizer: Tokenizer = {
  defaultLanguage: PLAIN_LANGUAGE,
  tokenize: (code, language) =>
    window.Prism.tokenize(code, getGrammar(language ?? PLAIN_LANGUAGE) ?? {}),
};

/** The "```lang " typing shortcut, keeping languages Prism doesn't know. */
export const CODE_SHORTCUT: ElementTransformer = {
  ...CODE,
  replace: (parentNode, children, match, isImport) => {
    if (match[1]) registerCodeLanguage(match[1]);
    return CODE.replace(parentNode, children, match, isImport);
  },
};
