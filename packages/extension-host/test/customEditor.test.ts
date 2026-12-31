import { beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (event: any) => void;

// A minimal VS Code: one document with CRLF line endings, whose edits are applied asynchronously
const mock = vi.hoisted(() => ({
  text: '',
  rejectEdits: false,
  listeners: new Set<(event: any) => void>(),
}));

vi.mock('vscode', () => {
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
  const uri = (path: string) => ({ path, toString: () => path });
  return {
    Range,
    WorkspaceEdit,
    ColorThemeKind: { Dark: 2, Light: 1, HighContrast: 3, HighContrastLight: 4 },
    Uri: { joinPath: (base: { path: string }, ...rest: string[]) => uri([base.path, ...rest].join('/')) },
    window: {
      activeColorTheme: { kind: 2 },
      onDidChangeActiveColorTheme: () => disposable,
    },
    workspace: {
      getWorkspaceFolder: () => undefined,
      getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
      onDidChangeConfiguration: () => disposable,
      onDidChangeTextDocument: (listener: Listener) => {
        mock.listeners.add(listener);
        return { dispose: () => mock.listeners.delete(listener) };
      },
      applyEdit: async (edit: WorkspaceEdit) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (mock.rejectEdits) return false;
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

let sent: { type: string; text?: string }[];
let receive: (message: unknown) => Promise<void>;

async function open(text: string) {
  mock.text = text;
  mock.rejectEdits = false;
  mock.listeners.clear();
  sent = [];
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
  await provider.resolveCustomTextEditor(document as never, panel as never, {} as never);
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('SlashMDEditorProvider', () => {
  it('sends the document with LF line endings', async () => {
    await open('a\r\nb\r\n');
    await receive({ type: 'REQUEST_INIT' });
    expect(sent[0]).toMatchObject({ type: 'DOC_INIT', text: 'a\nb\n' });
  });

  it('applies updates in order when they arrive faster than VS Code applies them', async () => {
    await open('a\r\nb\r\n');
    const updates = ['a1\nb\n', 'a1\n\nb2\n', 'x\n\n\nb23\n', 'b23\nend\n'];
    await Promise.all(updates.map((text) => receive({ type: 'UPDATE_TEXT', text })));
    expect(mock.text).toBe('b23\r\nend\r\n');
    expect(sent).toEqual([]); // and doesn't echo them back
  });

  it('forwards changes made outside the webview', async () => {
    await open('a\r\n');
    setText('changed\r\n');
    expect(sent).toEqual([{ type: 'DOC_CHANGED', text: 'changed\n' }]);
  });

  it('forwards a change that arrives while an update is being applied', async () => {
    await open('a\r\nb\r\n');
    const update = receive({ type: 'UPDATE_TEXT', text: 'a\nb!\n' });
    await Promise.resolve();
    setText('A\r\nb\r\n');
    await update;
    expect(sent[0]).toEqual({ type: 'DOC_CHANGED', text: 'A\n' + 'b\n' });
  });

  it('reports an update that could not be applied, and carries on', async () => {
    await open('a\r\n');
    mock.rejectEdits = true;
    await receive({ type: 'UPDATE_TEXT', text: 'b\n' });
    expect(sent).toMatchObject([{ type: 'ERROR' }]);
    mock.rejectEdits = false;
    await receive({ type: 'UPDATE_TEXT', text: 'c\n' });
    expect(mock.text).toBe('c\r\n');
  });
});
