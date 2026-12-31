// Loads, edits and reloads random documents. Finds combinations that nobody thought of.
// A failure prints its seed; run only that one with SEED=<seed> npm test
import { CodeNode, CodeHighlightNode, registerCodeHighlighting } from '@lexical/code';
import { LinkNode } from '@lexical/link';
import { ListItemNode, ListNode } from '@lexical/list';
import { HeadingNode, QuoteNode } from '@lexical/rich-text';
import { TableCellNode, TableNode, TableRowNode } from '@lexical/table';
import { $createTextNode, $getRoot, $getSelection, $isElementNode, $isRangeSelection, createEditor } from 'lexical';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { exportMarkdown, loadMarkdown } from '../src/app/mapper';
import { mergeText } from '../src/app/mergeText';
import { codeTokenizer } from '../src/app/editor/codeLanguages';
import * as nodes from '../src/app/editor/nodes';
import { parseMarkdown } from '../src/markdown/parse';

const BLOCKS = [
  'Para one *x* **y**', 'Line $a_1 \\\\ b$ [[W]]', 'snake_case and 5 * 3 < 4 & c', 'a  \nb\\\nc', '\u3000x', 'emoji 👩‍👩‍👧 end',
  '# H\\_x', 'Setext\n===', '***', '    code',
  '  * a\n  * b\n    1. c', '- [ ] t\n- [x] u\n  - v', '1) a\n2) b\n\n   more',
  '> q\n>\n> - l', '> [!NOTE]\n> hi\n>\n> - l\n> - m\n>\n> ```js\n> x\n> ```', '> [!TIP]\n> - l\n>\n> end',
  '```js\nconst a = 1;\n\nb()\n```', '  ```\n  ind\n  ```', '$$\nx_1 \\\\\ny\n$$',
  '|a|b|\n|-|:-:|\n|1<br>2|`x`|', '| a | b |\n| - | - |\n| 1 | `x|y` | z |',
  '<p align="center"><img src="a.png" width="50%"> T <img src="b.png"></p>', '<img src="z.png" width="30">',
  '![i](a.png)', 'x ![i](a.png) y', '<!-- c -->', '<details>\n<summary>S</summary>\n\nin\n\n- z\n\n</details>',
  '<details open>\n<summary>S</summary>\n\n<details>\n<summary>T</summary>\n\nin\n\n</details>\n\nout\n\n</details>',
  '[r]: http://x.y/a_b', 'See [r] and [^1]', '[^1]: note',
];
const GAPS = ['\n\n', '\n\n', '\n\n\n', '\n\n  \n\n'];

function createRandom(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return (state >> 8) % below;
  };
}

function setUpEditor() {
  const own = [
    nodes.CalloutNode, nodes.ToggleContainerNode, nodes.ToggleTitleNode, nodes.ToggleContentNode,
    nodes.ImageNode, nodes.HorizontalRuleNode, nodes.RawMarkdownNode,
  ];
  const editor = createEditor({
    nodes: [
      HeadingNode, QuoteNode, ListNode, ListItemNode, CodeNode, CodeHighlightNode, LinkNode,
      TableNode, TableRowNode, TableCellNode, ...own,
    ],
    onError: (error) => {
      throw error;
    },
  });
  editor.setRootElement(document.body.appendChild(document.createElement('div')));
  registerCodeHighlighting(editor, codeTokenizer);
  return editor;
}

const SEEDS = process.env.SEED ? [Number(process.env.SEED)] : Array.from({ length: 200 }, (_, i) => i + 1);

describe('random documents', () => {
  beforeAll(() => void vi.spyOn(console, 'log').mockImplementation(() => {}));

  it('keep every block that is not edited, whatever happens around it', () => {
    let checked = 0;
    for (const seed of SEEDS) {
      const random = createRandom(seed);
      const pick = <T>(list: T[]) => list[random(list.length)];
      const editor = setUpEditor();
      const pickBlocks = () => Array.from({ length: 1 + random(7) }, () => pick(BLOCKS));
      let blocks = pickBlocks();

      for (let step = 0; step < 6; step++) {
        // The file changes elsewhere, while the caret is somewhere in the document
        const at = random(blocks.length);
        const change = random(4);
        if (change === 0) blocks.splice(at, 0, pick(BLOCKS));
        else if (change === 1 && blocks.length > 1) blocks.splice(at, 1);
        else if (change === 2) blocks[at] = pick(BLOCKS);
        else blocks = pickBlocks();
        const text = blocks.join(pick(GAPS)) + '\n';
        const where = `seed ${seed}, step ${step}, document ${JSON.stringify(text)}`;

        loadMarkdown(editor, text);
        expect(exportMarkdown(editor), `Loading changed it: ${where}`).toBe(text);
        editor.getEditorState().read(() => {
          const selection = $getSelection();
          if ($isRangeSelection(selection)) expect(selection.anchor.getNode().isAttached(), where).toBe(true);
        });

        // The user types in one block
        let edited = -1;
        editor.update(
          () => {
            edited = random($getRoot().getChildrenSize());
            let node = $getRoot().getChildAtIndex(edited);
            if (!$isElementNode(node)) return void (edited = -1);
            for (let last = node.getLastChild(); $isElementNode(last); last = node.getLastChild()) node = last;
            node.append($createTextNode('!')).selectEnd();
          },
          { discrete: true }
        );
        const sources = parseMarkdown(text).root.children.map(({ position }) =>
          text.slice(position!.start.offset, position!.end.offset)
        );
        const count = editor.getEditorState().read(() => $getRoot().getChildrenSize());
        const result = exportMarkdown(editor);
        // A toggle is one block in the editor, but several in Markdown
        if (edited !== -1 && count === sources.length) {
          let from = 0;
          sources.forEach((source, index) => {
            if (index === edited) return;
            const position = result.indexOf(source, from);
            expect(position, `Editing block ${edited} changed block ${index}: ${where}\nresult ${JSON.stringify(result)}`).not.toBe(-1);
            from = position + source.length;
          });
          checked++;
        }
        loadMarkdown(editor, result);
        expect(exportMarkdown(editor), `Reloading an edit changed it: ${where}`).toBe(result);
      }
    }
    if (SEEDS.length > 1) expect(checked).toBeGreaterThan(SEEDS.length * 3);
  }, 60_000);

  it('keep both what was typed and what changed elsewhere, in different lines', () => {
    for (const seed of SEEDS) {
      const random = createRandom(seed);
      const lines = Array.from({ length: 3 + random(6) }, (_, i) => `line ${i}`);
      const typedIn = random(lines.length);
      const mine = lines.map((line, i) => (i === typedIn ? `${line} MINE` : line));
      const changes = lines.map((_, i) => i !== typedIn && random(2) === 0);
      const change = (list: string[]) => list.map((line, i) => (changes[i] ? `AGENT ${line}\nadded` : line));
      expect(mergeText(lines.join('\n'), mine.join('\n'), change(lines).join('\n')), `seed ${seed}`).toBe(
        change(mine).join('\n')
      );
    }
  });
});
