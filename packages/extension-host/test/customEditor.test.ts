import { beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (event: any) => void;

// A minimal VS Code: one document with CRLF line endings, whose edits are applied asynchronously
const mock = vi.hoisted(() => ({
  text: '',
  rejectEdits: false,
  workspace: undefined as { uri: { path: string } } | undefined,
  settings: {} as Record<string, unknown>,
  files: [] as string[],
  listeners: new Set<(event: any) => void>(),
  /** Something that changes the document right before the next edit is applied */
  beforeEdit: undefined as (() => void) | undefined,
  save: undefined as ((event: any) => void) | undefined,
}));

vi.mock('vscode', async () => {
  const { posix } = await import('node:path');
  const disposable = { dispose() {} };
  class Range {
    constructor(public sl: number, public sc: number, public el: number, public ec: number) {}
  }
  class WorkspaceEdit {
    edits: { range: Range; text: string }[] = [];
    replace(_uri: unknown, range: Range, text: string) {
      this.edits.push({ range, text });
    }
  }
  const uri = (path: string) => ({ path, fsPath: path, toString: () => path });
  return {
    Range,
    WorkspaceEdit,
    ColorThemeKind: { Dark: 2, Light: 1, HighContrast: 3, HighContrastLight: 4 },
    Uri: { joinPath: (base: { path: string }, ...rest: string[]) => uri(posix.join(base.path, ...rest)) },
    window: {
      activeColorTheme: { kind: 2 },
      onDidChangeActiveColorTheme: () => disposable,
    },
    workspace: {
      getWorkspaceFolder: () => mock.workspace,
      getConfiguration: () => ({ get: (key: string, fallback: unknown) => mock.settings[key] ?? fallback }),
      fs: {
        stat: async () => Promise.reject(new Error('not found')),
        createDirectory: async () => {},
        writeFile: async ({ path }: { path: string }) => void mock.files.push(path),
      },
      onDidChangeConfiguration: () => disposable,
      onDidChangeTextDocument: (listener: Listener) => {
        mock.listeners.add(listener);
        return { dispose: () => mock.listeners.delete(listener) };
      },
      onWillSaveTextDocument: (listener: Listener) => {
        mock.save = listener;
        return disposable;
      },
      applyEdit: async (edit: WorkspaceEdit) => {
        const before = mock.text;
        await new Promise((resolve) => setTimeout(resolve, 5));
        mock.beforeEdit?.();
        mock.beforeEdit = undefined;
        // VS Code rejects an edit if the document changed since it was made
        if (mock.rejectEdits || mock.text !== before) return false;
        for (const { range, text } of edit.edits) {
          const lines = mock.text.split('\r\n');
          const offset = (line: number, character: number) =>
            lines.slice(0, line).reduce((n, l) => n + l.length + 2, 0) + character;
          setText(
            mock.text.slice(0, offset(range.sl, range.sc)) +
              text.replace(/\n/g, '\r\n') +
              mock.text.slice(offset(range.el, range.ec))
          );
        }
        return true;
      },
    },
  };
});

const document = {
  uri: { path: '/notes/test.md', toString: () => '/notes/test.md' },
  getText: () => mock.text,
};

function setText(text: string) {
  mock.text = text;
  mock.listeners.forEach((listener) => listener({ document, contentChanges: [{}] }));
}

const { SlashMDEditorProvider } = await import('../src/customEditor');

let sent: { type: string; text?: string; revision?: number }[];
let lastId: number;
let receive: (message: unknown) => Promise<void>;

async function open(text: string) {
  mock.text = text;
  mock.rejectEdits = false;
  mock.listeners.clear();
  sent = [];
  lastId = 0;
  const panel = {
    onDidDispose: () => {},
    webview: {
      cspSource: '',
      asWebviewUri: (uri: unknown) => uri,
      postMessage: (message: { type: string }) => sent.push(message),
      onDidReceiveMessage: (handler: typeof receive) => {
        receive = handler;
        return { dispose() {} };
      },
    },
  };
  const provider = new SlashMDEditorProvider({ extensionUri: { path: '/ext' } } as never);
  // The document is also sent 100 ms after opening. On a slow computer that would be during a test.
  const timers = vi.spyOn(globalThis, 'setTimeout').mockReturnValue(0 as never);
  await provider.resolveCustomTextEditor(document as never, panel as never, {} as never);
  timers.mockRestore();
}

/** An update by the webview, made to the last text it was sent unless specified otherwise */
const update = (text: string, revision = sent.findLast((m) => m.revision)?.revision ?? 0) =>
  receive({ type: 'UPDATE_TEXT', text, id: ++lastId, revision });

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('SlashMDEditorProvider', () => {
  it.each([
    ['document', '../assets/pic.png'],
    ['workspace', 'assets/pic.png'],
  ])('writes image paths that resolve from the %s', async (resolution, relPath) => {
    mock.workspace = { uri: { path: '/' } };
    mock.settings = { 'assets.imagePathResolution': resolution };
    mock.files = [];
    await open('a\r\n');
    await receive({ type: 'WRITE_ASSET', dataUri: 'data:image/png;base64,AAAA', suggestedName: 'pic.png' });
    mock.workspace = undefined;
    mock.settings = {};

    expect(mock.files).toEqual(['/assets/pic.png']);
    const message = sent.find(({ type }) => type === 'ASSET_WRITTEN') as unknown as Record<string, unknown>;
    expect(message).toMatchObject({ relPath, webviewUri: '/assets/pic.png' });
  });

  it('writes image paths on Windows, where the drive letter can be in upper or lower case', async () => {
    mock.workspace = { uri: { path: '/C:/work' } };
    const { path } = document.uri;
    document.uri.path = '/c:/work/docs/test.md';
    await open('a\r\n');
    await receive({ type: 'WRITE_ASSET', dataUri: 'data:image/png;base64,AAAA', suggestedName: 'pic.png' });
    document.uri.path = path;
    mock.workspace = undefined;
    expect(sent.at(-1)).toMatchObject({ type: 'ASSET_WRITTEN', relPath: '../assets/pic.png' });
  });

  it('sends the document with LF line endings', async () => {
    await open('a\r\nb\r\n');
    await receive({ type: 'REQUEST_INIT' });
    expect(sent[0]).toMatchObject({ type: 'DOC_INIT', text: 'a\nb\n' });
  });

  it('applies updates in order when they arrive faster than VS Code applies them', async () => {
    await open('a\r\nb\r\n');
    const updates = ['a1\nb\n', 'a1\n\nb2\n', 'x\n\n\nb23\n', 'b23\nend\n'];
    await Promise.all(updates.map((text) => update(text)));
    expect(mock.text).toBe('b23\r\nend\r\n');
    // and doesn't echo them back
    expect(sent).toEqual([1, 2, 3, 4].map((id) => ({ type: 'TEXT_ACCEPTED', id })));
  });

  it('forwards changes made outside the webview', async () => {
    await open('a\r\n');
    setText('changed\r\n');
    expect(sent).toEqual([{ type: 'DOC_CHANGED', text: 'changed\n', revision: 1 }]);
  });

  it('drops an update when the document changes before it is applied, and forwards the change', async () => {
    await open('a\r\nb\r\n');
    mock.beforeEdit = () => setText('A\r\nb\r\n');
    await update('a\nb!\n');
    expect(mock.text).toBe('A\r\nb\r\n');
    expect(sent).toEqual([{ type: 'DOC_CHANGED', text: 'A\nb\n', revision: 1 }]);

    // The webview combines the two
    await update('A\nb!\n');
    expect(mock.text).toBe('A\r\nb!\r\n');
  });

  it('accepts an update when the document gets the same text first, as when both sides undo', async () => {
    await open('a\r\nb\r\n');
    mock.beforeEdit = () => setText('a\r\n');
    await update('a\n');
    expect(mock.text).toBe('a\r\n');
    expect(sent).toEqual([{ type: 'TEXT_ACCEPTED', id: 1 }]);
  });

  it('drops updates that were sent before the webview received a change', async () => {
    await open('a\r\nb\r\n');
    setText('A\r\nb\r\n');
    await update('a\nb!\n', 0);
    expect(mock.text).toBe('A\r\nb\r\n');
    expect(sent.map(({ type }) => type)).toEqual(['DOC_CHANGED']);
  });

  it('waits for what was just typed before the document is saved', async () => {
    await open('a\r\n');
    await receive({ type: 'REQUEST_INIT' });
    let saved: Promise<void> | undefined;
    mock.save!({ document, waitUntil: (promise: Promise<void>) => (saved = promise) });
    expect(sent.at(-1)).toEqual({ type: 'FLUSH' });
    void update('ab\n');
    void receive({ type: 'FLUSHED' });
    await saved;
    expect(mock.text).toBe('ab\r\n');
  });

  it('reports an update that could not be applied, and carries on', async () => {
    await open('a\r\n');
    mock.rejectEdits = true;
    await update('b\n');
    expect(sent).toMatchObject([{ type: 'ERROR' }]);
    mock.rejectEdits = false;
    await update('c\n');
    expect(mock.text).toBe('c\r\n');
  });
});
