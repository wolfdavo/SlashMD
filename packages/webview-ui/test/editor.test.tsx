// Runs the real editor against a stand-in for the extension host, checking what ends up in the file.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { $isCodeNode } from '@lexical/code';
import { $createListItemNode, $createListNode, $isListItemNode, $isListNode } from '@lexical/list';
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isTextNode,
  UNDO_COMMAND,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
  type RangeSelection,
} from 'lexical';
import { $isQuoteNode } from '@lexical/rich-text';
import { $isTableCellNode } from '@lexical/table';
import { $isCalloutNode, $isImageNode } from '../src/app/editor/nodes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeDocumentEdit } from '../../extension-host/src/documentSync';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const settings = {
  assetsFolder: 'assets', imagePathResolution: 'document', formatWrap: 0,
  calloutsStyle: 'admonition', togglesSyntax: 'details', mathEnabled: false, mermaidEnabled: false,
  codeTheme: 'auto', headingColor: '', h1Color: '', h2Color: '', h3Color: '', h4Color: '',
  h5Color: '', h1Indent: '', h2Indent: '', h3Indent: '', h4Indent: '', h5Indent: '',
  boldColor: '', italicColor: '',
};

let file: string;
let writes: number;
let revision = 0;
let flushes = 0;
let eol: string;
let root: Root;

/** How long an update takes to reach the file. The file can change in the meantime. */
let latency = 0;

const receive = (message: object) =>
  act(() => void window.dispatchEvent(new MessageEvent('message', { data: message })));

// Like the extension host, which doesn't accept updates made to an older revision
const postMessage = vi.fn((message: { type: string; text?: string; id?: number; revision?: number }) => {
  if (message.type === 'FLUSHED') flushes++;
  if (message.type !== 'UPDATE_TEXT') return;
  setTimeout(() => {
    if (message.revision !== revision) return;
    write(message.text!);
    receive({ type: 'TEXT_ACCEPTED', id: message.id });
  }, latency);
});
function write(text: string) {
  writes++;
  const edit = computeDocumentEdit(file, text);
  if (!edit) return;
  const lines = file.split(eol);
  const offset = (p: { line: number; character: number }) =>
    lines.slice(0, p.line).reduce((n, l) => n + l.length + eol.length, 0) + p.character;
  file =
    file.slice(0, offset(edit.start)) +
    edit.newText.replace(/\n/g, eol) +
    file.slice(offset(edit.end));
}
window.acquireVsCodeApi = () => ({ postMessage, getState: () => null, setState: () => {} });

const { App } = await import('../src/app/App');

const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(1000)));

async function send(message: { type: string }) {
  receive(message.type.startsWith('DOC_') ? { ...message, revision: ++revision } : message);
  await settle();
}

async function open(text: string, lineEnding = '\n'): Promise<LexicalEditor> {
  eol = lineEnding;
  file = text.replace(/\n/g, eol);
  writes = 0;
  latency = 0;
  await act(async () => root.render(<App />));
  await send({ type: 'DOC_INIT', text, settings });
  const input = document.querySelector('.editor-input') as HTMLElement & { __lexicalEditor: LexicalEditor };
  return input.__lexicalEditor;
}

async function edit(editor: LexicalEditor, change: () => void) {
  await act(async () => editor.update(change));
  await settle();
}

function find<T extends LexicalNode>(match: (n: LexicalNode) => n is T, from?: ElementNode): T {
  const search = (parent: ElementNode): T | undefined => {
    for (const child of parent.getChildren()) {
      if (match(child)) return child;
      const inner = $isElementNode(child) ? search(child) : undefined;
      if (inner) return inner;
    }
  };
  const found = search(from ?? $getRoot());
  if (!found) throw new Error('Node not found');
  return found;
}

const text = () => file.replace(/\r\n/g, '\n');
/** Add a paragraph at the end of the document */
const append = (editor: LexicalEditor, value: string) =>
  edit(editor, () => void $getRoot().selectEnd().insertParagraph()?.append($createTextNode(value)));
/** Add "!" to the end of the nth block, so that the block has to be written out again */
const touch = (editor: LexicalEditor, index = 0) =>
  edit(editor, () => {
    let node = $getRoot().getChildAtIndex(index) as ElementNode;
    while ($isElementNode(node.getLastChild())) node = node.getLastChild() as ElementNode;
    node.append($createTextNode('!'));
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

// Everything here is written in a way SlashMD wouldn't write it, or can't represent
const KITCHEN_SINK = `---
title: Notes
tags: [a, b]
---
Setext heading
===

* star   list
* [x] done
* [ ] todo

1) one
3) two

   \`\`\`bash
   npm install
   \`\`\`

- a

  second paragraph
- b
    - nested

| left | right |
|:--|--:|
| 1 | 2 |

Hard  
break, **bold [link](https://x.y "t")**, ***both***, __under__, <kbd>K</kbd> and [ref].[^1]
**Heading:**
![](a.png)

![](a.png)
![](b.png)
\`\`\`mermaid
graph TD
\`\`\`
~~~js title="x"
code
~~~

    indented code

\`\`\`
no language
\`\`\`

> quote
>
> - list in quote

> [!NOTE]
> A *callout*

<details>
<summary>More</summary>

Hidden \`text\`

</details>

<details><summary>One line</summary>content</details>

<div align="center">

Centered

</div>

<!-- comment -->



[ref]: https://example.com
[^1]: Footnote
***
Last line without newline`;

describe('files are not modified by opening them', () => {
  it.each([['LF', '\n'], ['CRLF', '\r\n']])('with %s line endings', async (_name, lineEnding) => {
    await open(KITCHEN_SINK, lineEnding);
    expect(writes).toBe(0);
    expect(text()).toBe(KITCHEN_SINK);
  });

  it('when the file is empty', async () => {
    await open('');
    expect(writes).toBe(0);
  });
});

describe('editing one block leaves the rest of the file alone', () => {
  it('when adding a paragraph', async () => {
    const editor = await open(KITCHEN_SINK, '\r\n');
    await append(editor, 'New');
    expect(text()).toBe(`${KITCHEN_SINK}\n\nNew\n`);
    expect(file.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('when changing a paragraph', async () => {
    const editor = await open('* a\n* b\n\n\ntext\n\n+ c');
    await touch(editor, 1);
    expect(file).toBe('* a\n* b\n\ntext!\n\n+ c');
  });

  it('when a change is undone', async () => {
    const editor = await open(KITCHEN_SINK);
    await append(editor, 'New');
    await edit(editor, () => $getRoot().getLastChild()!.remove());
    expect(file).toBe(KITCHEN_SINK);
  });

  it('when undoing right after opening', async () => {
    const editor = await open(KITCHEN_SINK);
    await act(async () => void editor.dispatchCommand(UNDO_COMMAND, undefined));
    await settle();
    expect(file).toBe(KITCHEN_SINK);
  });

  it('when the last block is an unclosed code fence', async () => {
    const editor = await open('```js\ncode');
    await edit(editor, () => {
      $getRoot().append($createParagraphNode().append($createTextNode('New')));
    });
    expect(file).toBe('```js\ncode\n```\n\nNew\n');
  });

  it.each([
    ['list', '  * a\n  * b'],
    ['code block', '  ```py\n  if x:\n      y\n  ```'],
  ])('including the indentation of a %s', async (_name, block) => {
    const editor = await open(`intro\n\n${block}\n`);
    await touch(editor);
    expect(file).toBe(`intro!\n\n${block}\n`);
  });
});

describe('code blocks (#4, #9)', () => {
  it.each([['LF', '\n'], ['CRLF', '\r\n']])('typing in one with %s', async (_name, lineEnding) => {
    const editor = await open('## header\n```\ncode\n```\n\nafter\n', lineEnding);
    for (const char of ' very long string of code') {
      await edit(editor, () => {
        const code = find($isCodeNode);
        code.getLastDescendant()!.insertAfter($createTextNode(char));
      });
    }
    expect(text()).toBe('## header\n\n```\ncode very long string of code\n```\n\nafter\n');
  });

  it.each(['mermaid', 'bash', 'go', 'js title="x"', 'extend', 'c++', ''])(
    'keep the info string %j when edited',
    async (info) => {
      const editor = await open(`\`\`\`${info}\nx\n\`\`\`\n`);
      await touch(editor);
      expect(file).toBe(`\`\`\`${info}\nx!\n\`\`\`\n`);
    }
  );
});

describe('lists', () => {
  it('stay on separate lines in a new CRLF file, with indented items under their parent (#7)', async () => {
    const editor = await open('', '\r\n');
    await edit(editor, () => {
      const list = $createListNode('bullet');
      list.append($createListItemNode().append($createTextNode('Point 1')));
      $getRoot().clear().append(list);
    });
    await edit(editor, () => {
      find($isListNode).append($createListItemNode().append($createTextNode('Point 2')));
    });
    for (const label of ['Bullet 1', 'Bullet 2']) {
      await edit(editor, () => {
        const item = $createListItemNode().append($createTextNode(label));
        find($isListNode).append(item);
        item.setIndent(1);
      });
    }
    expect(text()).toBe('- Point 1\n- Point 2\n  - Bullet 1\n  - Bullet 2\n');
  });

  it.each([
    ['task lists (#8)', '- [x] done\n- [ ] todo', '- [x] done\n- [ ] todo!'],
    ['mixed lists', '- plain\n- [x] done', '- plain\n- [x] done!'],
    ['numbered task lists', '1. [x] done', '1. [x] done!'],
    ['start numbers', '3. a\n4. b', '3. a\n4. b!'],
    ['code in items', '1. Run\n   ```bash\n   npm i\n   ```\n2. Done', '1. Run\n   ```bash\n   npm i\n   ```\n2. Done!'],
    ['paragraphs in items', '- a\n\n  b\n- c', '- a\n\n  b\n- c!'],
    ['tasks with subtasks', '- [x] a\n  - [ ] b\n  - [x] c\n- [ ] d', '- [x] a\n  - [ ] b\n  - [x] c\n- [ ] d!'],
    ['text after a nested list', '- a\n  - b\n\n  c\n- d', '- a\n\n  - b\n\n  c\n- d!'],
    ['nested lists', '- a\n  - b\n    1. c\n- d', '- a\n  - b\n    1. c\n- d!'],
  ])('keep %s', async (_name, before, after) => {
    const editor = await open(before + '\n');
    await touch(editor);
    expect(file).toBe(after + '\n');
  });

  it('show the bullet or checkbox of an item that has a nested list', async () => {
    await open('- [x] a\n  - [ ] b\n\n1. c\n   - d\n');
    // Leave out the items that only hold a nested list
    const items = [...document.querySelectorAll('.editor-input li')].filter((li) => !li.querySelector('li'));
    for (const label of ['a', 'b', 'c', 'd']) {
      const item = items.find((li) => li.textContent === label);
      expect(item, label).toBeDefined();
      expect(item!.classList.contains('editor-nested-listitem')).toBe(false);
    }
  });

  it('can have items checked', async () => {
    const editor = await open('- [ ] a\n- [ ] b\n');
    await edit(editor, () => find($isListItemNode).setChecked(true));
    expect(file).toBe('- [x] a\n- [ ] b\n');
  });
});

describe('an edited block keeps', () => {
  it.each([
    ['links in bold text', '**see [docs](d.md "t")** x', '[**docs**](d.md "t")'],
    ['nested formats', '**a *b* c** ~~d~~', '**a *b* c** ~~d~~!'],
    ['bold italics', '***both*** x', '***both*** x!'],
    ['bold code', '**`x`** y', '**`x`** y!'],
    ['hard breaks', 'a\\\nb', 'a\\\nb!'],
    ['inline HTML', 'Press <kbd>K</kbd> now', 'Press <kbd>K</kbd> now!'],
    ['reference links', '[text][ref] x\n\n[ref]: https://example.com', '[text][ref] x!\n\n[ref]: https://example.com'],
    ['footnotes', 'x[^1] y\n\n[^1]: note', 'x[^1] y!\n\n[^1]: note'],
    ['images next to text (#10)', '![alt](a.png)\n**Bold** x', '![alt](a.png)\n**Bold** x!'],
    ['paragraphs in quotes', '> a\n>\n> b', '> a\n>\n> b!'],
    ['lists in quotes', '> - a\n> - b\n>\n> c', '> - a\n> - b\n>\n> c!'],
    ['callouts that start with a list', '> [!NOTE]\n> - a\n> - b\n>\n> c', '> [!NOTE]\n>\n> - a\n> - b\n>\n> c!'],
    ['callouts that start with code', '> [!TIP]\n> ```sh\n> ls\n> ```\n>\n> c', '> [!TIP]\n>\n> ```sh\n> ls\n> ```\n>\n> c!'],
    ['inline math', 'if $a_1 \\\\ b \\{c\\}$ x', 'if $a_1 \\\\ b \\{c\\}$ x!'],
    ['display math', '$$\na_1 & b \\\\\n\\{c\\}\n$$\nx', '$$\na_1 & b \\\\\n\\{c\\}\n$$\nx!'],
    ['math in tables', '| a |\n| - |\n| $x \\| y_1$ b |', '| $x \\| y_1$ b! |'],
    ['prices', '*$5* and $10_000, not \\*$5\\*', '*$5* and $10\\_000, not \\*$5\\*!'],
    ['wikilinks', '[[My Page|x]] y', '[[My Page|x]] y!'],
    ['line breaks in tables', '| a |\n| - |\n| 1<br>2 |', '| 1<br>2! |'],
    ['callouts', '> [!TIP]\n> A **b** c', '> [!TIP]\n> A **b** c!'],
    ['table alignment', '| a | b |\n| :- | -: |\n| 1 | 2 |', '| a  |  b |\n| :- | -: |\n| 1  | 2! |'],
    ['spaces', 'hello ', 'hello!'],
  ])('%s', async (_name, before, after) => {
    const editor = await open(before + '\n');
    await touch(editor);
    expect(file).toContain(after);
  });

  it('text ending in a space without writing "&#x20;"', async () => {
    const editor = await open('');
    await append(editor, 'hello ');
    expect(file).not.toContain('&#x20;');
  });
});

describe('nothing on screen is left out of the file', () => {
  const bullets = (...items: string[]) =>
    $createListNode('bullet').append(
      ...items.map((item) => $createListItemNode().append($createTextNode(item)))
    );
  const paragraph = (text: string) => $createParagraphNode().append($createTextNode(text));

  it('in a callout', async () => {
    const editor = await open('> [!NOTE]\n> a\n');
    await edit(editor, () => void find($isCalloutNode).append(bullets('b', 'c')));
    expect(file).toBe('> [!NOTE]\n> a\n>\n> - b\n> - c\n');
    await edit(editor, () => void find($isCalloutNode).getFirstChild()!.remove());
    expect(file).toBe('> [!NOTE]\n>\n> - b\n> - c\n');
  });

  it('in a table cell', async () => {
    const editor = await open('| a |\n| - |\n| x |\n');
    const cell = () => find($isTableCellNode, $getRoot().getFirstChildOrThrow<ElementNode>().getLastChild() as ElementNode);
    await edit(editor, () => void cell().append(paragraph('y'), bullets('b', 'c')));
    expect(file).toContain('| x<br>y<br>b<br>c |');
  });

  it('in a quote', async () => {
    const editor = await open('> x\n');
    await edit(editor, () => {
      find($isQuoteNode).append(paragraph('y'), bullets('b'));
    });
    expect(file).toBe('> x\n>\n> y\n>\n> - b\n');
  });

  it('when typing block shortcuts in a table cell', async () => {
    const editor = await open('| a |\n| - |\n| x |\n');
    const text = () => find($isTextNode, $getRoot().getFirstChildOrThrow<ElementNode>().getLastChild() as ElementNode);
    await edit(editor, () => void text().setTextContent('-').select());
    await edit(editor, () => ($getSelection() as RangeSelection).insertText(' '));
    await edit(editor, () => ($getSelection() as RangeSelection).insertText('item'));
    expect(document.querySelector('.editor-input ul')).toBeNull();
    expect(file).toContain('- item |');
  });
});

describe('HTML around an image', () => {
  const html = '<p align="center">\n  <a href="x"><img src="a.png" width="45%"></a>\n  <img src="b.png">\n  Text\n</p>';

  it('survives a new block below it', async () => {
    const editor = await open(`${html}\n`);
    expect(document.querySelectorAll('.editor-input img')).toHaveLength(1);
    await append(editor, 'new');
    expect(file).toBe(`${html}\n\nnew\n`);
  });

  it('survives edits in the same toggle', async () => {
    const editor = await open(`<details>\n<summary>t</summary>\n\n${html}\n\nx\n\n</details>\n`);
    await touch(editor);
    expect(file).toContain(html);
    expect(file).toContain('x!');
  });

  it('survives resizing the image', async () => {
    const editor = await open(`${html}\n`);
    await edit(editor, () => find($isImageNode).setWidth(200));
    expect(file).toBe(`${html.replace('width="45%"', 'width="200"')}\n`);
  });

  it('does not turn into a divider', async () => {
    await open('<div>\ntext\n<hr>\nmore\n</div>\n');
    expect(document.querySelector('.editor-input')!.textContent).toContain('more');
  });
});

describe('the slash menu', () => {
  it.each([
    ['in the middle of a line', 'one /head two', 9, '# two'],
    ['before another slash', '/head see a/b', 5, '# see a/b'],
  ])('keeps the text after the caret %s', async (_name, text, caret, expected) => {
    const editor = await open('x\n');
    // jsdom has no layout
    Range.prototype.getBoundingClientRect = () => new DOMRect();
    Element.prototype.scrollIntoView = () => {};
    await edit(editor, () => void find($isTextNode).setTextContent(text).select(caret, caret));
    expect(document.querySelector('.slash-menu')).not.toBeNull();
    await act(async () => {
      const target = document.querySelector('.editor-input')!;
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await settle();
    expect(file).toContain(expected);
  });
});

describe('tables with more cells in a row than in the header', () => {
  const table = "| a | b |\n|--|:-:|\n| `x` | `'S' | 'M'` | <img src=\"i.png\"> |\n| 1 | 2 |";

  it.each([
    ['at the top level', `${table}\n`],
    ['in a quote', `${table.replace(/^/gm, '> ')}\n`],
    ['in a list', `- item\n\n${table.replace(/^/gm, '  ')}\n`],
    ['in a toggle', `<details>\n<summary>t</summary>\n\n${table}\n\n</details>\n`],
  ])('are kept as source %s', async (_name, text) => {
    const editor = await open(text);
    expect(document.querySelector('.editor-input table, .editor-input img')).toBeNull();
    expect(document.querySelector('.editor-input')!.textContent).toContain("`'S' | 'M'`");

    await touch(editor);
    expect(file).not.toBe(text);
    for (const line of text.split('\n').filter((l) => l.includes('|'))) expect(file).toContain(line);
  });

  it('become a table again once they are fixed', async () => {
    await open(`${table.replace("' | '", "' \\| '").replace(/ <img.*> \|/, '')}\n`);
    expect([...document.querySelectorAll('tr')].map((row) => row.children.length)).toEqual([2, 2, 2]);
  });

  it('do not include tables with missing cells', async () => {
    await open('| a | b |\n| - | - |\n| 1 |\n');
    expect(document.querySelector('table')).not.toBeNull();
  });
});

describe('changes from outside the editor', () => {
  it('are shown, and later edits build on them', async () => {
    const editor = await open('one\n');
    await touch(editor);
    file = 'two\n';
    await send({ type: 'DOC_CHANGED', text: file });
    expect(file).toBe('two\n');
    await touch(editor);
    expect(file).toBe('two!\n');
  });

  const change = (text: string) => {
    file = text;
    receive({ type: 'DOC_CHANGED', text, revision: ++revision });
  };
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const type = (editor: LexicalEditor, text: string) =>
    act(async () => editor.update(() => ($getSelection() as RangeSelection).insertText(text)));
  const caretAtEndOf = (editor: LexicalEditor, index: number) =>
    edit(editor, () => void ($getRoot().getChildAtIndex(index) as ElementNode).selectEnd());

  it('are kept when they arrive right after typing', async () => {
    const editor = await open('one\n\ntwo\n');
    await caretAtEndOf(editor, 0);
    await type(editor, 'A');
    await wait(150);
    change('oneA\n\nTWO\n');
    await type(editor, 'B');
    await settle();
    expect(file).toBe('oneAB\n\nTWO\n');
  });

  it.each([
    ['below', 'one\n\ntwo\n\nTHREE\n', 'one\n\ntwoAB\n\nTHREE\n'],
    ['above', 'ONE more\n\ntwo\n\nthree\n', 'ONE more\n\ntwoAB\n\nthree\n'],
    ['on both sides', 'ONE\n\ntwo\n\nTHREE\n', 'ONE\n\ntwoAB\n\nTHREE\n'],
  ])('do not remove what was typed but not sent yet: %s', async (_name, changed, expected) => {
    const editor = await open('one\n\ntwo\n\nthree\n');
    await caretAtEndOf(editor, 1);
    await type(editor, 'A');
    change(changed);
    await type(editor, 'B');
    await settle();
    expect(file).toBe(expected);
  });

  it('leave the caret where it was, also in a block that changed', async () => {
    const editor = await open('---\ntitle: x\n---\n\none\n\ntwo **bold** end\n');
    await caretAtEndOf(editor, 2);
    change('---\ntitle: y\n---\n\nnew\n\none\n\ntwo **bold** end\n');
    await type(editor, 'A');
    await settle();
    expect(file).toBe('---\ntitle: y\n---\n\nnew\n\none\n\ntwo **bold** endA\n');

    change(file.replace('endA', 'endA, more'));
    await type(editor, 'B');
    await settle();
    expect(file).toContain('two **bold** endAB, more');
  });

  it('leave the caret in a new, empty paragraph', async () => {
    const editor = await open('one\n\ntwo  \n');
    await edit(editor, () => void $getRoot().append($createParagraphNode()).selectEnd());
    change('one\n\ntwo\n');
    await type(editor, 'A');
    await settle();
    expect(file).toBe('one\n\ntwo\n\nA\n');
  });

  it('are not undone, and undo does not reformat the file', async () => {
    const editor = await open('* a\n* b\n\nend\n');
    await touch(editor, 1);
    const changed = '* a\n* b\n* c\n\nend!\n';
    change(changed);
    await settle();
    await act(async () => void editor.dispatchCommand(UNDO_COMMAND, undefined));
    await settle();
    expect(file).toBe(changed);
  });

  it('can be followed by edits that can be undone', async () => {
    const editor = await open('one\n');
    change('two\n');
    await settle();
    await touch(editor);
    expect(file).toBe('two!\n');
    await act(async () => void editor.dispatchCommand(UNDO_COMMAND, undefined));
    await settle();
    expect(file).toBe('two\n');
  });

  it('do nothing when VS Code undoes the same edit', async () => {
    const editor = await open('* a\n\nend\n');
    await caretAtEndOf(editor, 1);
    await type(editor, 'A');
    await settle();
    await act(async () => void editor.dispatchCommand(UNDO_COMMAND, undefined));
    change('* a\n\nend\n');
    await settle();
    await type(editor, 'B');
    await settle();
    expect(file).toBe('* a\n\nendB\n');
  });

  it('are kept when they arrive while an update is on its way', async () => {
    const editor = await open('one\n\ntwo\n');
    await caretAtEndOf(editor, 0);
    latency = 50;
    await type(editor, 'A');
    await wait(20);
    change('one\n\nTWO\n');
    await wait(5);
    await type(editor, 'B');
    await settle();
    expect(file).toBe('oneAB\n\nTWO\n');
  });

  it('are kept when several arrive while typing goes on', async () => {
    const editor = await open('one\n\ntwo\n\nthree\n');
    await caretAtEndOf(editor, 1);
    latency = 30;
    for (let i = 0; i < 30; i++) {
      await type(editor, String(i % 10));
      if (i % 3 === 0) change(file.replace(/three.*/, `three${i}`));
      if (i % 7 === 0) change(file.replace(/one.*/, `one${i}`));
      await wait((i * 13) % 60);
    }
    await settle();
    expect(file).toBe(`one28\n\ntwo${'0123456789'.repeat(3)}\n\nthree27\n`);
  });

  it('are shown when they restore the original text', async () => {
    const editor = await open('one\n');
    await touch(editor);
    expect(file).toBe('one!\n');
    file = 'one\n';
    await send({ type: 'DOC_CHANGED', text: file });
    expect(editor.getEditorState().read(() => $getRoot().getTextContent())).toBe('one');
  });
});

describe('what was typed is sent', () => {
  it('right away after a pause, so that VS Code knows about unsaved changes', async () => {
    const editor = await open('one\n');
    await act(async () => editor.update(() => void $getRoot().selectEnd().insertText(' ')));
    await act(async () => void (await vi.advanceTimersByTimeAsync(30)));
    expect(file).toBe('one\n'); // Markdown has no space at the end of a line
    await act(async () => editor.update(() => void $getRoot().selectEnd().insertText('A')));
    // One key can cause several updates
    vi.setSystemTime(Date.now() + 2);
    await act(async () => editor.update(() => void $getRoot().selectEnd().insertText('B')));
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    expect(file).toMatch(/^one AB?\n$/);
    await settle();
    expect(file).toBe('one AB\n');
  });

  it('regularly during non-stop typing, even if the browser holds back timers', async () => {
    const editor = await open('one\n');
    const timers = vi.spyOn(window, 'setTimeout').mockImplementation(() => 0 as never);
    for (let i = 0; i < 30; i++) {
      vi.setSystemTime(Date.now() + 50);
      await act(async () => editor.update(() => void $getRoot().selectEnd().insertText('x')));
    }
    timers.mockRestore();
    const texts = postMessage.mock.calls.map(([message]) => message.text).filter((sent) => sent?.startsWith('onex'));
    expect(texts[0]).toBe('onex\n');
    expect(texts.at(-1)!.length).toBeGreaterThan(20);
  });

  it('when VS Code is about to save the file', async () => {
    const editor = await open('one\n');
    const type = (text: string) =>
      act(async () => editor.update(() => void $getRoot().selectEnd().insertText(text)));
    await type('A');
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    await type('B');
    flushes = 0;
    receive({ type: 'FLUSH' });
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    expect(file).toBe('oneAB\n');
    expect(flushes).toBe(1);
  });
});
