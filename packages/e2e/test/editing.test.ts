// Search and toggles, used like a person does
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

describe('search', () => {
  const search = async (file: OpenFile, query: string) => {
    await file.press(`${MOD}+f`);
    await file.frame.locator('.search-input').fill(query);
  };
  const expectCount = async (file: OpenFile, expected: string) => {
    const count = file.frame.locator('.search-count');
    await waitFor(`"${expected}"`, async () => (await count.textContent()) === expected, 8000).catch(async (error) => {
      throw new Error(`${error}, it shows "${await count.textContent()}"`);
    });
  };
  const scrollTop = (file: OpenFile) => file.content.evaluate(() => Math.round(window.scrollY));
  /** The text of the current match, if it can be seen */
  const visibleMatch = (file: OpenFile) =>
    file.content.evaluate(() => {
      const highlights = (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights;
      const range = [...(highlights.get('search-current') ?? [])][0];
      const box = range?.getBoundingClientRect();
      return box && box.height > 0 && box.top >= 0 && box.bottom <= window.innerHeight ? range.toString() : null;
    });

  it('does not freeze in a long document with many matches', async () => {
    const paragraph = 'The quick brown fox **jumps over** the lazy dog, `here` and there, every single evening.';
    const file = await editor.open('long.md', Array.from({ length: 400 }, (_, i) => `${i} ${paragraph}`).join('\n\n') + '\n');
    await file.press(`${MOD}+f`);
    await file.frame.locator('.search-input').waitFor();
    // The longest time that the editor did not react
    const longestPause = file.content.evaluate(
      () =>
        new Promise<number>((resolve) => {
          let longest = 0;
          let last = performance.now();
          const end = last + 4000;
          const check = () => {
            const now = performance.now();
            longest = Math.max(longest, now - last);
            last = now;
            if (now < end) requestAnimationFrame(check);
            else resolve(longest);
          };
          check();
        })
    );
    await file.type('e');
    await expectCount(file, '1 of 4800');
    for (let i = 0; i < 10; i++) {
      await file.content.evaluate(() => window.scrollBy(0, 300));
      await sleep(50);
    }
    expect(await longestPause).toBeLessThan(1000);
  });

  it('stays where the user is while they edit', async () => {
    const lines = Array.from({ length: 80 }, (_, i) => `Paragraph ${i} has a word.`);
    const file = await editor.open('stay.md', lines.join('\n\n') + '\n');
    await search(file, 'word');
    await expectCount(file, '1 of 80');
    await file.content.getByText('Paragraph 60 ').scrollIntoViewIfNeeded();
    await sleep(500);
    const position = await scrollTop(file);
    expect(position).toBeGreaterThan(500);
    await file.caretAfter('Paragraph 60 ');
    await file.type(' And another word');
    await expectCount(file, '1 of 81');
    await sleep(500);
    expect(await scrollTop(file)).toBe(position);
    lines[60] += ' And another word';
    await file.expectText(lines.join('\n\n') + '\n');
  });

  it('finds text across formatting and in code, and continues there after Escape', async () => {
    const filler = Array.from({ length: 40 }, (_, i) => `Filler ${i}`).join('\n\n');
    const text = `One **find** *me* now\n\n${filler}\n\n\`\`\`js\nconst find = me; // FIND ME\n\`\`\`\n\nLast find me here\n`;
    const file = await editor.open('find.md', text);
    await search(file, 'find me');
    await expectCount(file, '1 of 3');
    await waitFor('the first match', async () => (await visibleMatch(file)) === 'find me');
    await file.press('Enter');
    await expectCount(file, '2 of 3');
    await waitFor('the second match', async () => (await visibleMatch(file)) === 'FIND ME');
    await file.press('Enter');
    await expectCount(file, '3 of 3');
    await waitFor('the last match', async () => (await visibleMatch(file)) === 'find me');
    await file.press('Shift+Enter');
    await file.press('Enter');
    await expectCount(file, '3 of 3');
    await file.press('Escape');
    await file.type('!');
    await file.expectText(text.replace('Last find me', 'Last find me!'));
  });

  it('shows matches in closed toggles without changing the file', async () => {
    const text = 'Start\n\n<details>\n<summary>Outer</summary>\n\n<details>\n<summary>Inner</summary>\n\nhidden needle\n\n</details>\n\n</details>\n';
    const file = await editor.open('hidden.md', text);
    await search(file, 'needle');
    await expectCount(file, '1 of 1');
    await waitFor('the match', async () => (await visibleMatch(file)) === 'needle');
    await sleep(1200);
    expect(await file.document()).toEqual({ text, isDirty: false });
  });

  it('highlights matches in a visible color', async () => {
    const file = await editor.open('color.md', 'a word and a word\n');
    await search(file, 'word');
    await expectCount(file, '1 of 2');
    const colors = await file.content.evaluate((element) =>
      ['search-match', 'search-current'].map(
        (name) => getComputedStyle(element.querySelector('p')!, `::highlight(${name})`).backgroundColor
      )
    );
    expect(new Set(colors).size).toBe(2);
    for (const color of colors) expect(color).not.toBe('rgba(0, 0, 0, 0)');
  });
});

describe('toggles', () => {
  it('can be written with the keyboard, and continued below', async () => {
    const file = await editor.open('toggle.md', 'Start\n');
    await file.caretAfter('Start');
    await file.press('Enter');
    await file.type('/toggle');
    await file.frame.locator('.slash-menu-item').first().waitFor();
    await file.press('Enter');
    await file.type('Mine');
    await file.press('Enter');
    await file.type('body');
    await file.press('Enter');
    await file.type('more');
    await file.press('Enter');
    await file.press('Enter');
    await file.type('Out');
    const expected = 'Start\n\n<details open><summary>Mine</summary>\n\nbody\n\nmore\n\n</details>\n\nOut\n';
    await file.expectText(expected);
    await file.save();
    const reopened = await editor.reopen('toggle.md');
    await reopened.content.locator('.toggle-title').getByText('Mine').waitFor();
    await reopened.content.locator('.toggle-content-area').getByText('more').waitFor();
    await reopened.expectText(expected);
  });

  it('keep the title in one line when pressing Enter in it', async () => {
    const file = await editor.open('title.md', '<details>\n<summary>Title</summary>\n\nbody\n\n</details>\n');
    await file.caretAfter('Title');
    await file.press('Enter');
    await file.type('new');
    await file.expectText('<details open><summary>Title</summary>\n\nnew\n\nbody\n\n</details>\n');
  });

  it('at the end of a file can be left with the down arrow', async () => {
    const text = '<details open>\n<summary>Title</summary>\n\nbody\n\n</details>\n';
    const file = await editor.open('end.md', text);
    await file.caretAfter('body');
    await file.press('ArrowDown');
    await file.type('Out');
    await file.expectText(`${text}\nOut\n`);
  });

  it('put the text after the caret in the content when pressing Enter in the title', async () => {
    const file = await editor.open('split.md', '<details>\n<summary>Title rest</summary>\n\n</details>\n');
    await file.caretAfter('Title');
    for (let i = 0; i < 5; i++) await file.press('ArrowLeft');
    await sleep(100);
    await file.press('Enter');
    await file.expectText('<details open><summary>Title</summary>\n\nrest\n\n</details>\n');
  });

  it('open and close by clicking the arrow, also inside another toggle', async () => {
    const text = '<details open>\n<summary>Outer</summary>\n\n<details>\n<summary>Inner</summary>\n\nbody\n\n</details>\n\n</details>\n';
    const file = await editor.open('nested.md', text);
    const body = file.content.getByText('body');
    expect(await body.isVisible()).toBe(false);
    const arrow = file.content.locator('.toggle-title', { hasText: 'Inner' });
    await arrow.click({ position: { x: 12, y: 12 } });
    await body.waitFor({ state: 'visible' });
    await arrow.click({ position: { x: 12, y: 12 } });
    await body.waitFor({ state: 'hidden' });
  });
});
