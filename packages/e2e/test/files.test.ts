import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, it } from 'vitest';
import { Editor, MOD } from './editor';
let editor: Editor;
beforeAll(async () => void (editor = await Editor.launch()));
afterAll(() => editor?.close());
for (const [name, wait, how] of [['key-fast', 0, 'key'], ['key-slow', 1500, 'key'], ['command-slow', 1500, 'command']] as const)
  it(name, async () => {
    const file = await editor.open(`${name}.md`, 'Start\n');
    await file.caretAfter('Start');
    await file.type(' typed', 30);
    await sleep(wait);
    const before = await file.document();
    const tab = await editor.page.locator('.tab.active').getAttribute('class');
    if (how === 'key') await file.press(`${MOD}+w`); else void editor.command('workbench.action.closeActiveEditor').catch(() => {});
    const log = [];
    for (let i = 0; i < 8; i++) { await sleep(150); log.push([await editor.page.locator('.monaco-dialog-box').count(), await editor.page.locator('.tab').count()]); }
    await editor.screenshot(name);
    console.log(`DIAG ${name} before=${JSON.stringify(before)} tab=${tab} log=${JSON.stringify(log)} after=${JSON.stringify(await file.document())} saved=${JSON.stringify(file.saved)} dialog=${(await editor.page.locator('.monaco-dialog-box').allInnerTexts()).join('|')}`);
    await editor.page.keyboard.press('Escape'); await sleep(200);
  });
it('fail to keep screenshots', () => { throw new Error('x'); });
