import { useEffect } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  registerMarkdownShortcuts,
  UNORDERED_LIST,
  ORDERED_LIST,
  CHECK_LIST,
  HEADING,
  QUOTE,
  type ElementTransformer,
} from '@lexical/markdown';
import { $isTableCellNode } from '@lexical/table';
import { $addUpdateTag, $createTextNode } from 'lexical';
import { CODE_SHORTCUT } from './codeLanguages';

// Table cells can't hold blocks, so what was typed there stays text. Lexical has already removed it
// by the time a transformer is called.
const outsideTables = (transformer: ElementTransformer): ElementTransformer => ({
  ...transformer,
  replace: (parentNode, children, match, isImport) => {
    if (!$isTableCellNode(parentNode.getParent())) {
      return transformer.replace(parentNode, children, match, isImport);
    }
    const typed = $createTextNode(match[0]);
    parentNode.splice(0, 0, [typed]);
    typed.select(match[0].length, match[0].length);
    // Or Lexical would see the same shortcut again, forever
    $addUpdateTag('historic');
  },
});

/**
 * Plugin that enables markdown shortcuts for common block types.
 *
 * Supported shortcuts:
 * - "- " or "* " → Bulleted list
 * - "1. " → Numbered list
 * - "[] " or "[ ] " → Todo/checkbox list
 * - "# ", "## ", "### " → Headings
 * - "> " → Block quote
 * - "```" → Code block
 */
export function MarkdownShortcutsPlugin(): null {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    // Register only element transformers for block-level shortcuts
    // We skip text format transformers (bold, italic) since we have a toolbar for those
    const transformers = [UNORDERED_LIST, ORDERED_LIST, CHECK_LIST, HEADING, QUOTE, CODE_SHORTCUT];
    return registerMarkdownShortcuts(editor, transformers.map(outsideTables));
  }, [editor]);

  return null;
}
