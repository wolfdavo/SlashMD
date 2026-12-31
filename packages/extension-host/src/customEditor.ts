import * as vscode from 'vscode';
import * as path from 'path';
import { generateNonce, buildCsp } from './csp';
import { getSettings, getThemeOverrides } from './types';
import { AssetService } from './assetService';
import { computeDocumentEdit, normalizeEol } from './documentSync';
import { UIToHostMessageSchema } from './validation';

/** On Windows the same folder can be both /C:/ and /c:/ */
const withLowerCaseDrive = (path: string) => path.replace(/^\/[A-Z]:/, (drive) => drive.toLowerCase());

export class SlashMDEditorProvider implements vscode.CustomTextEditorProvider {
  public static readonly viewType = 'slashmd.editor';

  private static readonly webviewOptions: vscode.WebviewOptions = {
    enableScripts: true,
    localResourceRoots: [],
  };

  constructor(private readonly context: vscode.ExtensionContext) {}

  public static register(context: vscode.ExtensionContext): vscode.Disposable {
    const provider = new SlashMDEditorProvider(context);
    const providerRegistration = vscode.window.registerCustomEditorProvider(
      SlashMDEditorProvider.viewType,
      provider,
      {
        webviewOptions: {
          retainContextWhenHidden: true,
        },
        supportsMultipleEditorsPerDocument: false,
      }
    );
    return providerRegistration;
  }

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    console.log('SlashMD: resolveCustomTextEditor called for', document.uri.toString());

    // Get workspace folder for asset service
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
    const assetService = new AssetService(workspaceFolder);

    // Configure webview
    const localResourceRoots = [
      vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
      vscode.Uri.joinPath(this.context.extensionUri, 'media'),
    ];
    // Add workspace folder to allow loading images from assets
    if (workspaceFolder) {
      localResourceRoots.push(workspaceFolder.uri);
    }
    webviewPanel.webview.options = {
      ...SlashMDEditorProvider.webviewOptions,
      localResourceRoots,
    };

    // Set initial HTML
    const html = this.getHtmlForWebview(webviewPanel.webview);
    console.log('SlashMD: Setting webview HTML, length:', html.length);
    webviewPanel.webview.html = html;

    // The text (LF) that the webview and the document last agreed on. A document change that ends
    // up at this text is the echo of our own edit; anything else came from outside the webview.
    let lastSyncedText = normalizeEol(document.getText());

    // Counts what the webview was sent. An update that was made to an older revision would undo a
    // change that the webview hadn't seen, so it is dropped: once the webview receives the change,
    // it combines the two and sends the result.
    let revision = 0;
    let applying: { text: string; id: number } | undefined;

    const accept = () => {
      if (!applying) return;
      webviewPanel.webview.postMessage({ type: 'TEXT_ACCEPTED', id: applying.id });
      applying = undefined;
    };

    // Edits are applied one at a time, each computed against the document as it is by then
    let editQueue: Promise<void> = Promise.resolve();

    const applyWebviewText = async (newText: string, id: number, madeTo: number) => {
      if (madeTo !== revision) return;
      applying = { text: normalizeEol(newText), id };
      const documentEdit = computeDocumentEdit(document.getText(), newText);
      if (!documentEdit) return accept();

      const { start, end } = documentEdit;
      const edit = new vscode.WorkspaceEdit();
      edit.replace(
        document.uri,
        new vscode.Range(start.line, start.character, end.line, end.character),
        documentEdit.newText
      );

      lastSyncedText = applying.text;
      const ok = await vscode.workspace.applyEdit(edit);
      console.log('DIAGHOST', Date.now(), 'applied', id, ok);
      if (ok) return accept();
      applying = undefined;
      // VS Code rejects edits to a document that has changed since. The webview gets that change.
      if (madeTo !== revision) return;
      lastSyncedText = normalizeEol(document.getText());
      throw new Error('VS Code rejected the edit');
    };

    // Before the document is saved, get what was typed in the last moments
    let isWebviewReady = false;
    let onFlushed: (() => void)[] = [];
    const flushWebview = async () => {
      await new Promise<void>((resolve) => {
        onFlushed.push(resolve);
        // Never keep the user from saving
        setTimeout(resolve, 1000);
        webviewPanel.webview.postMessage({ type: 'FLUSH' });
      });
      await editQueue;
    };

    // Send document content to webview
    const sendDocumentToWebview = () => {
      const text = normalizeEol(document.getText());
      lastSyncedText = text;
      revision++;
      console.log('SlashMD: Sending DOC_INIT to webview, text length:', text.length);

      // Generate base URI for resolving relative asset paths (workspace root)
      let assetBaseUri: string | undefined;
      if (workspaceFolder) {
        assetBaseUri = webviewPanel.webview.asWebviewUri(workspaceFolder.uri).toString();
        // Ensure it ends with a slash for proper path joining
        if (!assetBaseUri.endsWith('/')) {
          assetBaseUri += '/';
        }
      }

      // Generate URI for the document's directory (for document-relative path resolution)
      let documentDirUri: string | undefined;
      const documentDir = vscode.Uri.joinPath(document.uri, '..');
      documentDirUri = webviewPanel.webview.asWebviewUri(documentDir).toString();
      // Ensure it ends with a slash for proper path joining
      if (!documentDirUri.endsWith('/')) {
        documentDirUri += '/';
      }

      const settings = getSettings();
      webviewPanel.webview.postMessage({
        type: 'DOC_INIT',
        text: text,
        revision,
        settings,
        assetBaseUri,
        documentDirUri,
        themeOverrides: getThemeOverrides(settings),
      });
    };

    // Handle messages from webview with runtime validation
    const messageHandler = webviewPanel.webview.onDidReceiveMessage(
      async (rawMessage: unknown) => {
        // Runtime validation of incoming message
        const parseResult = UIToHostMessageSchema.safeParse(rawMessage);
        if (!parseResult.success) {
          console.error('SlashMD: Invalid message from webview:', parseResult.error.message);
          return;
        }

        const message = parseResult.data;
        console.log('SlashMD: Received validated message from webview:', message.type, 'DIAGHOST', Date.now(), 'got', message.type, (message as any).id, (message as any).revision, 'at', revision);

        switch (message.type) {
          case 'REQUEST_INIT':
            isWebviewReady = true;
            sendDocumentToWebview();
            break;

          case 'REQUEST_SETTINGS': {
            const reqSettings = getSettings();
            webviewPanel.webview.postMessage({
              type: 'SETTINGS_CHANGED',
              settings: reqSettings,
              themeOverrides: getThemeOverrides(reqSettings),
            });
            break;
          }

          case 'UPDATE_TEXT': {
            const { text, id, revision: madeTo } = message;
            editQueue = editQueue
              .then(() => applyWebviewText(text, id, madeTo))
              .catch((error) => {
                console.error('SlashMD: Failed to apply edit:', error);
                webviewPanel.webview.postMessage({
                  type: 'ERROR',
                  message: 'SlashMD could not write your last change to the file.',
                });
              });
            await editQueue;
            break;
          }

          case 'FLUSHED':
            onFlushed.forEach((resolve) => resolve());
            onFlushed = [];
            break;

          case 'WRITE_ASSET':
            if (message.dataUri) {
              try {
                const fileUri = await assetService.writeAsset(
                  message.dataUri,
                  message.suggestedName
                );
                // The path in the Markdown has to start where image paths are resolved from
                const base =
                  workspaceFolder && getSettings().imagePathResolution === 'workspace'
                    ? workspaceFolder.uri
                    : vscode.Uri.joinPath(document.uri, '..');
                webviewPanel.webview.postMessage({
                  type: 'ASSET_WRITTEN',
                  relPath: path.posix.relative(withLowerCaseDrive(base.path), withLowerCaseDrive(fileUri.path)),
                  webviewUri: webviewPanel.webview.asWebviewUri(fileUri).toString(),
                });
              } catch (error) {
                webviewPanel.webview.postMessage({
                  type: 'ERROR',
                  message: error instanceof Error ? error.message : 'Failed to write asset',
                });
              }
            }
            break;

        }
      }
    );

    // Handle external document changes
    const changeDocumentSubscription = vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.toString() !== document.uri.toString() || e.contentChanges.length === 0) {
        return;
      }
      const newText = normalizeEol(document.getText());
      if (newText === applying?.text) accept();
      if (newText !== lastSyncedText) {
        lastSyncedText = newText;
        revision++;
        console.log('DIAGHOST', Date.now(), 'outside', revision);
        webviewPanel.webview.postMessage({ type: 'DOC_CHANGED', text: newText, revision });
      }
    });

    const willSaveSubscription = vscode.workspace.onWillSaveTextDocument((e) => {
      if (isWebviewReady && e.document.uri.toString() === document.uri.toString()) {
        e.waitUntil(flushWebview());
      }
    });

    // Handle settings changes
    const configChangeSubscription = vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('slashmd')) {
        const newSettings = getSettings();
        webviewPanel.webview.postMessage({
          type: 'SETTINGS_CHANGED',
          settings: newSettings,
          themeOverrides: getThemeOverrides(newSettings),
        });
      }
    });

    // Handle VS Code theme changes (for auto theme detection)
    const themeChangeSubscription = vscode.window.onDidChangeActiveColorTheme(() => {
      const currentSettings = getSettings();
      // Only update if using auto theme
      if (currentSettings.codeTheme === 'auto') {
        webviewPanel.webview.postMessage({
          type: 'SETTINGS_CHANGED',
          settings: currentSettings,
          themeOverrides: getThemeOverrides(currentSettings),
        });
      }
    });

    // Cleanup on panel dispose
    webviewPanel.onDidDispose(() => {
      messageHandler.dispose();
      changeDocumentSubscription.dispose();
      willSaveSubscription.dispose();
      configChangeSubscription.dispose();
      themeChangeSubscription.dispose();
    });

    // Send initial content after a short delay to ensure webview is ready
    setTimeout(() => {
      sendDocumentToWebview();
    }, 100);
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const nonce = generateNonce();
    const csp = buildCsp(webview, nonce);

    // Get the webview bundle URI
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.js')
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.css')
    );

    console.log('SlashMD: Extension URI:', this.context.extensionUri.toString());
    console.log('SlashMD: Script URI:', scriptUri.toString());
    console.log('SlashMD: Style URI:', styleUri.toString());
    console.log('SlashMD: CSP:', csp);

    // SECURITY: Use safe DOM APIs for error display instead of innerHTML
    // The error handler uses textContent to prevent XSS
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link href="${styleUri}" rel="stylesheet">
  <title>SlashMD</title>
</head>
<body>
  <div id="root">
    <div style="padding: 20px; color: #888;">Loading SlashMD editor...</div>
  </div>
  <script nonce="${nonce}">
    console.log('SlashMD inline script running');
    window.onerror = function(msg, url, line, col, error) {
      console.error('SlashMD error:', msg, url, line, col, error);
      var root = document.getElementById('root');
      var errorDiv = document.createElement('div');
      errorDiv.style.cssText = 'color: red; padding: 20px;';
      errorDiv.textContent = 'Error: ' + String(msg);
      root.innerHTML = '';
      root.appendChild(errorDiv);
      return false;
    };
  </script>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
