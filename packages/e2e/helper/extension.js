// Runs inside the editor under test, next to SlashMD. Lets the tests do what other extensions and
// AI agents do: open, read and change documents.
const vscode = require('vscode');
const http = require('node:http');
const fs = require('node:fs');

const find = (path) =>
  vscode.workspace.textDocuments.find((d) => d.uri.scheme === 'file' && fs.realpathSync.native(d.uri.fsPath) === fs.realpathSync.native(path));

const changes = [];
const operations = {
  changes: () => changes,
  open: ({ path }) => vscode.commands.executeCommand('vscode.open', vscode.Uri.file(path)),
  document: ({ path }) => {
    const document = find(path);
    return document && { text: document.getText(), isDirty: document.isDirty };
  },
  /** Replace the first occurrence of `from`, computed on the document as it is right now */
  replace: async ({ path, from, to }) => {
    // VS Code rejects an edit if the document changed in the meantime
    for (let attempt = 0; attempt < 50; attempt++) {
      const document = find(path);
      const index = document.getText().indexOf(from);
      if (index === -1) throw new Error(`"${from}" is not in the document`);
      const edit = new vscode.WorkspaceEdit();
      const range = new vscode.Range(document.positionAt(index), document.positionAt(index + from.length));
      edit.replace(document.uri, range, to);
      if (await vscode.workspace.applyEdit(edit)) return true;
    }
    throw new Error('VS Code kept rejecting the edit');
  },
  command: ({ id }) => vscode.commands.executeCommand(id).then(() => null),
  configure: ({ key, value }) =>
    vscode.workspace.getConfiguration().update(key, value, vscode.ConfigurationTarget.Global),
  activeEditor: () => vscode.window.tabGroups.activeTabGroup.activeTab?.input?.viewType,
  extension: () => vscode.extensions.getExtension('slashmd.slashmd')?.packageJSON.version,
};

exports.activate = () => {
  vscode.workspace.onDidChangeTextDocument((e) => changes.push([Date.now(), e.document.fileName.slice(-12), e.document.isDirty, e.contentChanges.map((c) => c.text).join('|').slice(0, 80)]));
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', async () => {
      try {
        const { operation, ...args } = JSON.parse(body);
        response.end(JSON.stringify({ result: (await operations[operation](args)) ?? null }));
      } catch (error) {
        response.end(JSON.stringify({ error: String(error?.stack ?? error) }));
      }
    });
  });
  server.listen(0, '127.0.0.1', () =>
    fs.writeFileSync(process.env.SLASHMD_E2E_PORT_FILE, String(server.address().port))
  );
};
