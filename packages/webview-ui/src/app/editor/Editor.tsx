import { useCallback, useEffect, useRef, useMemo, useState } from 'react';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin';
import LexicalErrorBoundary from '@lexical/react/LexicalErrorBoundary';
import { ListPlugin } from '@lexical/react/LexicalListPlugin';
import { CheckListPlugin } from '@lexical/react/LexicalCheckListPlugin';
import { TabIndentationPlugin } from '@lexical/react/LexicalTabIndentationPlugin';
import { LinkPlugin } from '@lexical/react/LexicalLinkPlugin';
import { TablePlugin } from '@lexical/react/LexicalTablePlugin';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { HeadingNode, QuoteNode } from '@lexical/rich-text';
import { ListNode, ListItemNode } from '@lexical/list';
import { CodeNode, CodeHighlightNode, registerCodeHighlighting } from '@lexical/code';
import { LinkNode, AutoLinkNode } from '@lexical/link';
import { TableNode, TableRowNode, TableCellNode } from '@lexical/table';
import { CLEAR_HISTORY_COMMAND } from 'lexical';

import { Toolbar } from './Toolbar';
import { SlashMenuPlugin } from './SlashMenuPlugin';
import { DragHandlePlugin } from './DragHandlePlugin';
import { MarkdownShortcutsPlugin } from './MarkdownShortcutsPlugin';
import { TableActionsPlugin } from './TableActionsPlugin';
import { CodeBlockPlugin } from './CodeBlockPlugin';
import { TogglePlugin } from './TogglePlugin';
import { ImagePlugin } from './ImagePlugin';
import { BlockClickPlugin } from './BlockClickPlugin';
import { SearchPlugin } from './SearchPlugin';
import { AssetContext, createAssetContextValue } from './AssetContext';
import {
  CalloutNode,
  ToggleContainerNode,
  ToggleTitleNode,
  ToggleContentNode,
  ImageNode,
  HorizontalRuleNode,
  RawMarkdownNode,
} from './nodes';
import { loadMarkdown, exportMarkdown } from '../mapper';
import { Sync, type FileContent } from '../sync';
import { addMessageHandler, flushed } from '../../messaging';
import { codeTokenizer } from './codeLanguages';
import type { ImagePathResolution } from '../../types';

interface EditorProps {
  /** The file's content. A new object means the file was loaded or changed outside the editor. */
  content: FileContent;
  assetBaseUri?: string;
  documentDirUri?: string;
  imagePathResolution?: ImagePathResolution;
}

const editorTheme = {
  paragraph: 'editor-paragraph',
  heading: {
    h1: 'editor-heading-h1',
    h2: 'editor-heading-h2',
    h3: 'editor-heading-h3',
    h4: 'editor-heading-h4',
    h5: 'editor-heading-h5',
  },
  list: {
    ul: 'editor-list-ul',
    ol: 'editor-list-ol',
    listitem: 'editor-listitem',
    listitemChecked: 'editor-listitem-checked',
    listitemUnchecked: 'editor-listitem-unchecked',
    nested: {
      listitem: 'editor-nested-listitem',
    },
  },
  quote: 'editor-quote',
  code: 'editor-code',
  codeHighlight: {
    atrule: 'editor-tokenAttr',
    attr: 'editor-tokenAttr',
    boolean: 'editor-tokenProperty',
    builtin: 'editor-tokenSelector',
    cdata: 'editor-tokenComment',
    char: 'editor-tokenSelector',
    class: 'editor-tokenFunction',
    'class-name': 'editor-tokenFunction',
    comment: 'editor-tokenComment',
    constant: 'editor-tokenProperty',
    deleted: 'editor-tokenProperty',
    doctype: 'editor-tokenComment',
    entity: 'editor-tokenOperator',
    function: 'editor-tokenFunction',
    important: 'editor-tokenVariable',
    inserted: 'editor-tokenSelector',
    keyword: 'editor-tokenAttr',
    namespace: 'editor-tokenVariable',
    number: 'editor-tokenProperty',
    operator: 'editor-tokenOperator',
    prolog: 'editor-tokenComment',
    property: 'editor-tokenProperty',
    punctuation: 'editor-tokenPunctuation',
    regex: 'editor-tokenVariable',
    selector: 'editor-tokenSelector',
    string: 'editor-tokenSelector',
    symbol: 'editor-tokenProperty',
    tag: 'editor-tokenProperty',
    url: 'editor-tokenOperator',
    variable: 'editor-tokenVariable',
  },
  link: 'editor-link',
  table: 'editor-table',
  tableRow: 'editor-table-row',
  tableCell: 'editor-table-cell',
  tableCellHeader: 'editor-table-cell-header',
  text: {
    bold: 'editor-text-bold',
    italic: 'editor-text-italic',
    strikethrough: 'editor-text-strikethrough',
    code: 'editor-text-code',
    underline: 'editor-text-underline',
  },
};

function editorOnError(error: Error): void {
  console.error('Lexical error:', error);
}

const editorNodes = [
  HeadingNode,
  QuoteNode,
  ListNode,
  ListItemNode,
  CodeNode,
  CodeHighlightNode,
  LinkNode,
  AutoLinkNode,
  TableNode,
  TableRowNode,
  TableCellNode,
  CalloutNode,
  ToggleContainerNode,
  ToggleTitleNode,
  ToggleContentNode,
  ImageNode,
  HorizontalRuleNode,
  RawMarkdownNode,
];

// Plugin to enable syntax highlighting in code blocks
function CodeHighlightPlugin() {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    return registerCodeHighlighting(editor, codeTokenizer);
  }, [editor]);

  return null;
}

// Plugin to auto-focus the editor when it mounts
function AutoFocusPlugin() {
  const [editor] = useLexicalComposerContext();
  const hasFocused = useRef(false);

  useEffect(() => {
    if (hasFocused.current) return;
    hasFocused.current = true;

    // Small delay to ensure the editor is fully ready
    const timeoutId = setTimeout(() => {
      const rootElement = editor.getRootElement();
      if (rootElement) {
        // Focus without scrolling
        rootElement.focus({ preventScroll: true });
      }
    }, 100);

    return () => clearTimeout(timeoutId);
  }, [editor]);

  return null;
}

// Plugin to load the file's content, initially and whenever it changes outside the editor
function LoadContentPlugin({ content, sync }: { content: FileContent; sync: Sync }) {
  const [editor] = useLexicalComposerContext();
  const isLoaded = useRef(false);

  useEffect(() => {
    const current = exportMarkdown(editor);
    const text = sync.receive(content, current);
    // Often there is nothing to load: undo, for example, reaches both the editor and VS Code
    if (text !== current || !isLoaded.current) {
      // Undoing past this point would revert someone else's change. VS Code's own undo can do that.
      editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
      loadMarkdown(editor, text);
      isLoaded.current = true;
    }
    if (text === content.text) sync.loaded(exportMarkdown(editor));
    else sync.send(exportMarkdown(editor));
  }, [editor, content, sync]);

  return null;
}

// Once something was sent, wait for a pause in the typing before sending more, for performance
const DEBOUNCE_DELAY = 100;
// Send an update at least this often, however fast the user types
const MAX_DELAY = 500;

// Plugin to send what the user changes to the file
function SendChangesPlugin({ sync }: { sync: Sync }) {
  const [editor] = useLexicalComposerContext();
  const timer = useRef<number | null>(null);
  const firstUnsent = useRef(0);
  const isUrgent = useRef(false);
  const lastSent = useRef(-Infinity);

  const send = useCallback(() => {
    ((window as any).DIAG ??= []).push([Date.now(), 'timer', timer.current]);
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
    // A space at the end of a line, for example, doesn't change the file
    if (sync.send(exportMarkdown(editor))) lastSent.current = Date.now();
  }, [editor, sync]);

  const handleChange = useCallback(() => {
    const now = Date.now();
    ((window as any).DIAG ??= []).push([now, 'change', timer.current, isUrgent.current, now - lastSent.current]);
    if (timer.current === null) {
      firstUnsent.current = now;
      // After a pause the first change is sent right away. VS Code then knows that the file has
      // unsaved changes, and asks to save them when the user closes it.
      isUrgent.current = now - lastSent.current > DEBOUNCE_DELAY;
    } else {
      // One key can cause several updates, which must not postpone it
      if (isUrgent.current) return;
      clearTimeout(timer.current);
    }
    const delay = Math.min(DEBOUNCE_DELAY, firstUnsent.current + MAX_DELAY - now);
    timer.current = window.setTimeout(send, isUrgent.current ? 0 : Math.max(0, delay));
  }, [send]);

  useEffect(
    () =>
      addMessageHandler((message) => {
        if (message.type === 'TEXT_ACCEPTED') sync.accepted(message.id);
        if (message.type === 'FLUSH') {
          send();
          flushed();
        }
      }),
    [send, sync]
  );

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    []
  );

  return <OnChangePlugin onChange={handleChange} ignoreSelectionChange />;
}

export function Editor({ content, assetBaseUri, documentDirUri, imagePathResolution }: EditorProps) {
  const [sync] = useState(() => new Sync());

  const assetContextValue = useMemo(
    () => createAssetContextValue({ assetBaseUri, documentDirUri, imagePathResolution }),
    [assetBaseUri, documentDirUri, imagePathResolution]
  );

  const initialConfig = {
    namespace: 'SlashMD',
    theme: editorTheme,
    nodes: editorNodes,
    onError: editorOnError,
  };

  return (
    <AssetContext.Provider value={assetContextValue}>
      <LexicalComposer initialConfig={initialConfig}>
        <div className="editor-container">
          <div className="editor-inner">
            <RichTextPlugin
              contentEditable={
                <ContentEditable className="editor-input" aria-label="Markdown editor" />
              }
              placeholder={
                <div className="editor-placeholder">
                  Type '/' for commands...
                </div>
              }
              ErrorBoundary={LexicalErrorBoundary}
            />
            <HistoryPlugin />
            <ListPlugin />
            <CheckListPlugin />
            <TabIndentationPlugin />
            <LinkPlugin />
            <TablePlugin />
            <CodeHighlightPlugin />
            <SendChangesPlugin sync={sync} />
            <LoadContentPlugin content={content} sync={sync} />
            <AutoFocusPlugin />
            <SlashMenuPlugin />
            <DragHandlePlugin />
            <MarkdownShortcutsPlugin />
            <TableActionsPlugin />
            <CodeBlockPlugin />
            <TogglePlugin />
            <ImagePlugin />
            <BlockClickPlugin />
            <Toolbar />
            <SearchPlugin />
          </div>
        </div>
      </LexicalComposer>
    </AssetContext.Provider>
  );
}
