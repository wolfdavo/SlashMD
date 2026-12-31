import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, it } from 'vitest';
import { Editor } from './editor';
let editor: Editor;
beforeAll(async () => void (editor = await Editor.launch()));
afterAll(() => editor?.close());
for (const name of ['one', 'two', 'three'])
  it(name, async () => {
    const host: string[] = [];
    editor.page.on('console', (m) => { const x = /DIAGHOST.*/.exec(m.text()); if (x) host.push(x[0]); });
    const file = await editor.open(`${name}.md`, 'Start\n');
    await file.caretAfter('Start');
    await file.content.evaluate((el) => { el.ownerDocument.addEventListener('keydown', (e) => ((window as any).DIAG ??= []).push([Date.now(), 'key', e.key]), true); });
    const t0 = Date.now();
    await file.type(' typed', 30);
    const t1 = Date.now();
    await sleep(1500);
    const all: any[] = [...(await file.content.evaluate(() => (window as any).DIAG)).filter((d: any) => d[0] >= t0 - 300), ...(await editor.call<any[]>('changes')).filter((c) => c[0] >= t0).map((c) => [c[0], 'DOC', ...c.slice(1)]), ...host.map((h) => [Number(h.split(' ')[1]), 'HOST', h.slice(23)]).filter((h) => (h[0] as number) >= t0 - 300), [t1, 'TYPED']];
    for (const [t, ...rest] of all.sort((a, b) => a[0] - b[0])) console.log(`DIAG ${name} ${t - t0} ${JSON.stringify(rest)}`);
  });
