// Starts a real VS Code with the packaged extension, and drives it with real input.
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath } from '@vscode/test-electron';
import { chromium, type Browser, type FrameLocator, type Page } from 'playwright-core';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const VSIX = path.join(root, 'packages/extension-host/slashmd.vsix');
const HELPER = path.join(root, 'packages/e2e/helper');
const VSCE = path.join(root, 'node_modules/@vscode/vsce/vsce');

/** Cmd on macOS, Ctrl elsewhere */
export const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const END_OF_LINE = process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End';

type Truthy<T> = Exclude<T, false | null | undefined>;

export async function waitFor<T>(what: string, check: () => Promise<T> | T, timeout = 15_000): Promise<Truthy<T>> {
  const end = Date.now() + timeout;
  let last: unknown;
  do {
    try {
      const result = await check();
      if (result) return result as Truthy<T>;
    } catch (error) {
      last = error;
    }
    await sleep(50);
  } while (Date.now() < end);
  throw new Error(`Timed out waiting for ${what}${last ? `: ${last}` : ''}`);
}

export class Editor {
  /** Errors logged by the editor since the last call of takeErrors */
  private errors: string[] = [];

  private constructor(
    private readonly child: ChildProcess,
    private readonly browser: Browser,
    readonly page: Page,
    readonly folder: string,
    private readonly temporary: string,
    private readonly port: number
  ) {
    page.on('console', (message) => {
      if (/Lexical error|SlashMD error|SlashMD: (Failed|Invalid)/.test(message.text())) this.errors.push(message.text());
    });
  }

  takeErrors = () => this.errors.splice(0);

  static async launch(settings: Record<string, unknown> = {}): Promise<Editor> {
    if (!fs.existsSync(VSIX)) throw new Error('Run "npm run build && npm run package" first');
    // VSCODE_PATH: an installed VS Code to test in. VSCODE_VERSION: a version to download.
    // Release builds of Cursor can't be controlled by tests; test the VS Code version it is based on.
    const executable =
      process.env.VSCODE_PATH ??
      (await downloadAndUnzipVSCode({ version: process.env.VSCODE_VERSION ?? 'stable', extensionDevelopmentPath: root }));

    const temporary = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'smd-')));
    const folder = path.join(temporary, 'workspace');
    const profile = path.join(temporary, 'user');
    const extensions = path.join(temporary, 'extensions');
    const portFile = path.join(temporary, 'port');
    fs.mkdirSync(folder);
    fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
    fs.writeFileSync(
      path.join(profile, 'User/settings.json'),
      JSON.stringify({
        'files.autoSave': 'off',
        'window.dialogStyle': 'custom',
        'window.restoreWindows': 'none',
        'workbench.startupEditor': 'none',
        'security.workspace.trust.enabled': false,
        'telemetry.telemetryLevel': 'off',
        'update.mode': 'none',
        'extensions.autoUpdate': false,
        'extensions.autoCheckUpdates': false,
        'git.enabled': false,
        ...settings,
      })
    );

    const env: NodeJS.ProcessEnv = { ...process.env, SLASHMD_E2E_PORT_FILE: portFile };
    // Set when the tests are started from a terminal inside VS Code
    for (const name of Object.keys(env)) if (/^(ELECTRON_|VSCODE_(?!VERSION|PATH))/.test(name)) delete env[name];

    const [cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(executable, { reuseMachineInstall: true });
    const directories = [`--user-data-dir=${profile}`, `--extensions-dir=${extensions}`];
    // Installed like any other extension: development mode would change how VS Code behaves
    const helper = path.join(temporary, 'helper.vsix');
    const options = ['--no-dependencies', '--skip-license', '--allow-missing-repository', '--allow-star-activation'];
    execFileSync(process.execPath, [VSCE, 'package', ...options, '-o', helper], { cwd: HELPER, stdio: 'pipe' });
    const installs = [VSIX, helper].flatMap((file) => ['--install-extension', file]);
    const install = spawnSync(cli, [...cliArgs, ...directories, ...installs, '--force'], {
      env,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    if (install.status !== 0) throw new Error(`Installing the extension failed: ${install.stdout}${install.stderr}`);

    const child = spawn(
      executable,
      [
        ...directories,
        '--remote-debugging-port=0',
        '--skip-welcome',
        '--skip-release-notes',
        '--disable-workspace-trust',
        '--disable-telemetry',
        '--disable-gpu',
        ...(process.env.FLAGS ? ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] : []),
        '--no-sandbox',
        '--use-inmemory-secretstorage',
        folder,
      ],
      { env, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let output = '';
    child.stdout!.on('data', (data) => (output += data));
    child.stderr!.on('data', (data) => (output += data));

    try {
      const endpoint = await waitFor('the debugging port', () => {
        if (child.exitCode !== null) throw new Error('it exited');
        return /DevTools listening on (ws:\S+)/.exec(output)?.[1];
      }, 60_000);
      const browser = await chromium.connectOverCDP(endpoint, { noDefaults: true });
      const page = await waitFor('the window', () =>
        browser.contexts().flatMap((context) => context.pages()).find((p) => p.url().includes('workbench'))
      );
      const port = await waitFor('the helper extension', () => fs.existsSync(portFile) && Number(fs.readFileSync(portFile, 'utf8')), 60_000);
      return new Editor(child, browser, page, folder, temporary, port);
    } catch (error) {
      child.kill('SIGKILL');
      fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      throw new Error(`${error}\n${output.slice(-3000)}`);
    }
  }

  async call<T>(operation: string, args: object = {}): Promise<T> {
    const response = await fetch(`http://127.0.0.1:${this.port}`, {
      method: 'POST',
      body: JSON.stringify({ operation, ...args }),
    });
    const { result, error } = (await response.json()) as { result: T; error?: string };
    if (error) throw new Error(`${operation}: ${error}`);
    return result;
  }

  command = (id: string) => this.call('command', { id });

  /** Write a file and open it in SlashMD */
  async open(name: string, text: string): Promise<OpenFile> {
    const file = path.join(this.folder, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return this.reopen(name);
  }

  async reopen(name: string): Promise<OpenFile> {
    await this.command('workbench.action.files.saveAll');
    await this.command('workbench.action.closeAllEditors');
    return this.show(name);
  }

  /** Open a file once all other editors are closed */
  async show(name: string): Promise<OpenFile> {
    await waitFor('the previous editor to close', async () => (await this.page.locator('iframe.webview').count()) === 0);
    const file = new OpenFile(this, path.join(this.folder, name));
    await this.call('open', { path: file.path });
    await file.content.waitFor();
    // Loading is done once the editor has the focus
    await waitFor('the content', () => file.content.evaluate((element) => element.contains(document.activeElement)));
    return file;
  }

  async screenshot(name: string): Promise<void> {
    const directory = path.join(root, 'packages/e2e/screenshots');
    fs.mkdirSync(directory, { recursive: true });
    await this.page.screenshot({ path: path.join(directory, `${name.replace(/\W+/g, '-')}.png`) });
  }

  async close(): Promise<void> {
    await this.browser.close().catch(() => {});
    const exited = new Promise((resolve) => this.child.once('exit', resolve));
    this.child.kill();
    await Promise.race([exited, sleep(5000)]);
    if (this.child.exitCode === null) this.child.kill('SIGKILL');
    fs.rmSync(this.temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

/** A Markdown file that is open in SlashMD */
export class OpenFile {
  readonly frame: FrameLocator;

  constructor(
    private readonly editor: Editor,
    readonly path: string
  ) {
    this.frame = editor.page.frameLocator('iframe.webview.ready').frameLocator('#active-frame');
  }

  get content() {
    return this.frame.locator('.editor-input');
  }

  /** What is on disk */
  get saved(): string {
    return fs.readFileSync(this.path, 'utf8');
  }

  /** What VS Code has in memory */
  document = () => this.editor.call<{ text: string; isDirty: boolean }>('document', { path: this.path });

  /** Change the document like another extension or an AI agent does */
  replace = (from: string, to: string) => this.editor.call('replace', { path: this.path, from, to });

  /** Put the caret at the end of the line of text that contains `text` */
  async caretAfter(text: string): Promise<void> {
    await this.content.getByText(text).last().click();
    await this.settle();
    await this.press(END_OF_LINE);
    await this.settle();
  }

  /** Like a person, wait to see where the caret is. The browser tells the editor a moment later. */
  private settle = () => sleep(100);

  press = (key: string) => this.editor.page.keyboard.press(key);

  /** Type like a person, one key at a time */
  type = (text: string, delay = 20) => this.editor.page.keyboard.type(text, { delay });

  async save(): Promise<void> {
    await this.press(`${MOD}+s`);
    await waitFor('the file to be saved', async () => !(await this.document()).isDirty);
  }

  /** Wait until the document has this text, and stays that way */
  async expectText(expected: string): Promise<void> {
    let last = '';
    await waitFor('the text', async () => (last = (await this.document()).text) === expected, 5000).catch(() => {});
    await sleep(700);
    last = (await this.document()).text;
    if (last !== expected) {
      throw new Error(`Expected the document to be:\n${JSON.stringify(expected)}\nbut it is:\n${JSON.stringify(last)}`);
    }
  }
}
