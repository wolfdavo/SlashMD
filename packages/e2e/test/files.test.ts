// What matters most: the file on disk, after using the packaged extension in a real VS Code
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Editor, MOD, waitFor, type OpenFile } from './editor';

let editor: Editor;
beforeAll(async () => void (editor = await Editor.launch()));
afterAll(() => editor?.close());
afterEach(async ({ task }) => {
  if (task.result?.state === 'fail') await editor.screenshot(`${process.platform}-${task.name}`);
  expect(editor.takeErrors()).toEqual([]);
});

/** Milliseconds between keys for a very fast typist */
const FAST = 30;

const crlf = (text: string) => text.replace(/\n/g, '\r\n');

// Written in ways that SlashMD would not choose itself, so that any rewriting shows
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

it('tests the extension that was just packaged', async () => {
  const { version } = JSON.parse(fs.readFileSync(new URL('../../extension-host/package.json', import.meta.url), 'utf8'));
  // A release gets its version from the latest tag, not from package.json
  expect(await editor.call('extension')).toBe(process.env.EXPECTED_VERSION || version);
});

describe.each([['LF', (text: string) => text], ['CRLF', crlf]])('a file with %s line endings', (name, eol) => {
  it('is not modified by opening it', async () => {
    const file = await editor.open(`open-${name}.md`, eol(DOCUMENT));
    expect(await editor.call('activeEditor')).toBe('slashmd.editor');
    await sleep(1000);
    expect(await file.document()).toEqual({ text: eol(DOCUMENT), isDirty: false });
  });

  it('only changes where it is edited', async () => {
    const file = await editor.open(`edit-${name}.md`, eol(DOCUMENT));
    await file.caretAfter('Last paragraph');
    await file.type(' with more text');
    await file.press('Enter');
    await file.type('And another one');
    const expected = eol(DOCUMENT.replace('Last paragraph', 'Last paragraph with more text\n\nAnd another one'));
    await file.expectText(expected);
    await file.save();
    expect(file.saved).toBe(expected);

    const reopened = await editor.reopen(`edit-${name}.md`);
    await reopened.content.getByText('And another one').waitFor();
    await reopened.expectText(expected);
  });
});

describe('nothing that was typed is lost', () => {
  it('when saving right after typing', async () => {
    const file = await editor.open('save.md', 'Start\n\nEnd\n');
    await file.caretAfter('Start');
    let typed = '';
    // One word is typed in less time than an update takes, the other one in more
    for (const word of [' a', ' longer', ' b', ' and longer', ' c']) {
      await file.type(word, FAST);
      typed += word;
      await file.save();
      const expected = `Start${typed}\n\nEnd\n`;
      await waitFor(
        `"${typed}" to be saved`,
        async () => file.saved === expected && !(await file.document()).isDirty,
        3000
      );
      expect((await file.document()).text).toBe(expected);
    }
  });

  it('when closing the editor right after typing', async () => {
    const file = await editor.open('close.md', 'Start\n');
    await file.caretAfter('Start');
    await file.type(' typed', FAST);
    await file.press(`${MOD}+w`);
    // VS Code has to know that there is something to save
    const save = editor.page.locator('.monaco-dialog-box').getByText('Save', { exact: true });
    await save.waitFor({ timeout: 5000 }).catch(async (error) => {
      throw new Error(`VS Code did not ask to save ${JSON.stringify(await file.document())}: ${error}`);
    });
    await save.click({ timeout: 5000 });
    await waitFor('the file to be saved', () => file.saved === 'Start typed\n', 5000);
  });

  it('when switching to another editor and back', async () => {
    const file = await editor.open('switch.md', 'Start\n');
    await file.caretAfter('Start');
    await file.type(' typed', 0);
    await editor.command('workbench.action.files.newUntitledFile');
    await sleep(500);
    await editor.command('workbench.action.closeActiveEditor');
    await file.content.getByText('Start typed').waitFor();
    await file.expectText('Start typed\n');
  });

  it('when the slash menu is used in the middle of a line', async () => {
    const file = await editor.open('slash.md', 'Before after\n');
    await file.caretAfter('Before after');
    for (let i = 0; i < ' after'.length; i++) await file.press('ArrowLeft');
    await file.type(' /quo');
    await file.frame.locator('.slash-menu-item').first().waitFor();
    await file.press('Enter');
    await file.expectText('Before\n\n> after\n');
  });

  it('in lists in callouts and lines in table cells', async () => {
    const file = await editor.open('blocks.md', '> [!NOTE]\n> callout\n\n| a | b |\n| - | - |\n| x | y |\n');
    await file.caretAfter('callout');
    await file.press('Enter');
    await file.type('- item');
    await file.caretAfter('y');
    await file.press('Enter');
    await file.type('- more');
    const expected =
      '> [!NOTE]\n> callout\n>\n> - item\n\n| a | b           |\n| - | ----------- |\n| x | y<br>- more |\n';
    await file.expectText(expected);
    await file.save();
    await (await editor.reopen('blocks.md')).expectText(expected);
  });
});

describe('undo', () => {
  const undoAll = async (file: OpenFile, times = 15) => {
    for (let i = 0; i < times; i++) {
      await file.press(`${MOD}+z`);
      await sleep(60);
    }
  };

  it('goes back to exactly the original file', async () => {
    const file = await editor.open('undo.md', DOCUMENT);
    await file.caretAfter('star two');
    await file.type(' changed');
    await sleep(600);
    await file.press('Enter');
    await file.type('star three');
    await waitFor('the update', async () => (await file.document()).text.includes('star three'), 3000);
    await undoAll(file);
    await file.expectText(DOCUMENT);
  });

  it('after an outside change never mixes up the file', async () => {
    const file = await editor.open('undo-outside.md', DOCUMENT);
    await file.caretAfter('Last paragraph');
    await file.type(' typed');
    await sleep(600);
    await file.replace('star one', 'star AGENT');
    await file.content.getByText('star AGENT').waitFor();
    await file.type(' again');
    await sleep(600);
    await undoAll(file);
    await file.expectText(DOCUMENT);
    await file.caretAfter('Last paragraph');
    await file.type('!');
    await file.expectText(DOCUMENT.replace('Last paragraph', 'Last paragraph!'));
  });
});

describe('changes by other tools', () => {
  it('to the file on disk are shown, and typing builds on them', async () => {
    const file = await editor.open('disk.md', 'One\n\nTwo\n');
    fs.writeFileSync(file.path, 'One\n\nInserted\n\nTwo\n');
    await file.content.getByText('Inserted').waitFor();
    await file.caretAfter('Two');
    await file.type(' typed');
    await file.expectText('One\n\nInserted\n\nTwo typed\n');
  });

  // The hardest case: an agent works in the same file while the user keeps typing. Every key and
  // every change has to end up in the file, in order.
  it.each([
    ['above', 0],
    ['below', 1],
    ['on both sides', 2],
  ])('survive non-stop typing: %s', async (name, side) => {
    const changes = 40;
    const lines = (prefix: string) => Array.from({ length: changes }, (_, i) => `${prefix}${i};`);
    const text = (above: string[], typed: string, below: string[]) =>
      `* ${above.join('\n* ')}\n\nTyping:${typed}\n\n${below.join('\\\n')}\n`;
    const above = lines('up');
    const below = lines('down');
    const file = await editor.open(`agent-${side}.md`, text(above, '', below));
    await file.caretAfter('Typing:');

    const words = Array.from({ length: 80 }, (_, i) => ` w${i}`).join('');
    let typing = true;
    const typed = file.type(words, 25).finally(() => (typing = false));
    let made = 0;
    for (; made < changes && typing; made++) {
      const list = side === 0 || (side === 2 && made % 2) ? above : below;
      const line = list[made];
      list[made] = line.replace(';', ' by the agent;');
      await file.replace(line, list[made]);
      // Hit every moment of the update cycle
      await sleep((made * 37) % 190);
    }
    await typed;
    expect(made).toBeGreaterThan(20);
    await file.expectText(text(above, words, below));
    await file.save();
    expect(file.saved).toBe(text(above, words, below));
    await file.content.getByText(words.trim().slice(-20)).waitFor();
  });
});

describe('images', () => {
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4GBgYGJAQoAHxcCAk+Uzr4AAAAASUVORK5CYII=';

  it.each([
    ['document', '../assets/'],
    ['workspace', 'assets/'],
  ])('uploaded into a file in a subfolder are saved and shown, with paths from the %s', async (from, folder) => {
    await editor.call('configure', { key: 'slashmd.assets.imagePathResolution', value: from });
    const file = await editor.open(`docs/image-${from}.md`, 'Start\n');
    await file.caretAfter('Start');
    await file.press('Enter');
    await file.type('/image');
    await file.frame.locator('.slash-menu-item').first().waitFor();
    await file.press('Enter');
    await file.frame.locator('.image-modal input[type=file]').setInputFiles({
      name: 'pic.png',
      mimeType: 'image/png',
      buffer: Buffer.from(PNG, 'base64'),
    });
    await file.frame.locator('.image-modal-preview').waitFor();
    await file.frame.locator('.image-modal-button.primary').click();
    const { text } = await waitFor('the image', async () => {
      const document = await file.document();
      return document.text.includes('](') ? document : null;
    });
    const written = /!\[.*?\]\((.*?)\)/.exec(text)![1];
    expect(written).toMatch(new RegExp(`^${folder.replace(/\./g, '\\.')}[^/]+$`));
    const base = from === 'document' ? path.dirname(file.path) : editor.folder;
    expect(fs.readFileSync(path.join(base, written)).toString('base64')).toBe(PNG);

    const reopened = await editor.reopen(`docs/image-${from}.md`);
    const image = reopened.content.locator('img').first();
    await waitFor('the image to load', () => image.evaluate((img) => (img as HTMLImageElement).naturalWidth > 0));
  });
});
