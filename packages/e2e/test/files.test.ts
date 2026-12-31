
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, it } from 'vitest';
import { Editor } from './editor';
let editor: Editor;
beforeAll(async () => void (editor = await Editor.launch()));
afterAll(() => editor?.close());
const DOCUMENT = `---
title: "Keep me"
---

<p align="center">
  <img src="logo.png" width="50%">
  <b>Tagline</b>
</p>

Setext heading
===

First paragraph with __bold__ and *italic* text\\
and a second line.

* star one
* star two
    1. nested

- [ ] open
- [x] done

> [!NOTE]
> A callout
> - with a list

|a|b|
|-|:-:|
|cell one|cell two|

\`\`\`js title="x"
const a = 1;
\`\`\`

Math $a_1 \\\\ b$ and a [[Wiki Link]].

***

<details>
<summary>More</summary>

Inside

</details>

Last paragraph
`;


let bad = 0;
it('repeat', async () => {
    let host: string[] = [];
    editor.page.on('console', (m) => { const x = /DIAGHOST.*/.exec(m.text()); if (x) host.push(x[0]); });
    for (let n = 0; n < 20; n++) {
      host = [];
      const file = await editor.open(`u${n}.md`, DOCUMENT);
      await file.caretAfter('star two');
      await file.type(' changed');
      await sleep(600);
      const t0 = Date.now();
      await file.press('Enter');
      await file.type('star three');
      const t1 = Date.now();
      await sleep(600);
      const vis = await file.content.evaluate(() => document.visibilityState + ' focus=' + document.hasFocus() + ' lateness=' + Math.max(0, ...(window as any).DIAG.map((d: any, i: number, a: any[]) => d[1] === 'timer' && a[i - 1]?.[1] === 'change' ? d[0] - a[i - 1][0] - 100 : 0)));
      console.log(`DIAG run ${n} flags=${process.env.FLAGS} ${vis}`);
      const ok = (await file.document()).text.includes('star three');
      await sleep(ok ? 0 : 3000);
      if (!ok) bad++;
    }
    console.log('DIAG bad', bad);
}, 200000);
