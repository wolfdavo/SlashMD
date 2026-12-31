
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
    for (let n = 0; n < 25; n++) {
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
      const ok = (await file.document()).text.includes('star three');
      await sleep(ok ? 0 : 3000);
      if (ok && n > 0) continue;
      if (!ok) bad++;
      const later = (await file.document()).text.includes('star three');
      const all: any[] = [...(await file.content.evaluate(() => (window as any).DIAG)), ...(await editor.call<any[]>('changes')).filter((c) => c[1].endsWith(`u${n}.md`)).map((c) => [c[0], 'DOC', ...c.slice(1)]), ...host.map((h) => [Number(h.split(' ')[1]), 'HOST', h.slice(23)]), [t1, 'TYPED']];
      console.log(`DIAG run ${n} ok=${ok} later=${later}`);
      for (const [t, ...rest] of all.sort((a, b) => a[0] - b[0]).filter((x) => x[0] > t0 - 1000)) console.log(`DIAG ${n} ${t - t0} ${JSON.stringify(rest)}`);
    }
    console.log('DIAG bad', bad);
}, 200000);
