import { useEffect } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $findMatchingParent, mergeRegister } from '@lexical/utils';
import {
  $createParagraphNode,
  $getNearestNodeFromDOMNode,
  $isElementNode,
  $isParagraphNode,
  COMMAND_PRIORITY_LOW,
  INSERT_LINE_BREAK_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  $getSelection,
  $isRangeSelection,
  type LexicalNode,
  type PointType,
  type RangeSelection,
} from 'lexical';
import {
  $isToggleContainerNode,
  $isToggleTitleNode,
  $isToggleContentNode,
  ToggleContentNode,
} from './nodes';
import { REVEALED_CLASS } from './nodes/ToggleNode';

function $getContent(toggle: LexicalNode | null): ToggleContentNode | undefined {
  return $isToggleContainerNode(toggle) ? toggle.getChildren().find($isToggleContentNode) : undefined;
}

/** Enter in a title continues in the content, taking along the text after the caret */
function $leaveTitle(selection: RangeSelection): boolean {
  const $getTitle = (point: PointType) => $findMatchingParent(point.getNode(), $isToggleTitleNode);
  // The selection can include other blocks, so only then look where the caret is
  if (!selection.isCollapsed() && ($getTitle(selection.anchor) || $getTitle(selection.focus))) {
    selection.removeText();
  }
  const title = $getTitle(selection.anchor);
  const toggle = title?.getParent() ?? null;
  const content = $getContent(toggle);
  if (!title || !$isToggleContainerNode(toggle) || !content) return false;

  const isAtStart = selection.anchor.offset === 0 && !selection.anchor.getNode().getPreviousSibling();
  if (isAtStart && title.getTextContent()) {
    // Like in other blocks, make room above
    toggle.insertBefore($createParagraphNode());
    return true;
  }

  const paragraph = selection.insertParagraph() ?? $createParagraphNode();
  const first = content.getFirstChild();
  if (!first) content.append(paragraph);
  else if ($isParagraphNode(first) && first.isEmpty()) first.replace(paragraph);
  else first.insertBefore(paragraph);
  paragraph.selectStart();
  toggle.setOpen(true);
  return true;
}

/** Enter in an empty last paragraph continues below the toggle, as in lists and quotes */
function $leaveContent(selection: RangeSelection): boolean {
  const paragraph = selection.anchor.getNode();
  const content = paragraph.getParent();
  if (!selection.isCollapsed() || !$isParagraphNode(paragraph) || !paragraph.isEmpty()) return false;
  if (!$isToggleContentNode(content) || paragraph.getNextSibling()) return false;

  const below = $createParagraphNode();
  content.getParentOrThrow().insertAfter(below);
  below.selectStart();
  if (paragraph.getPreviousSibling()) paragraph.remove();
  return true;
}

/** Without this there is no way to continue below a toggle at the end of the document */
function $moveBelowLastToggle(selection: RangeSelection): boolean {
  const { anchor } = selection;
  const content = $findMatchingParent(anchor.getNode(), $isToggleContentNode);
  const toggle = content?.getParent();
  if (!selection.isCollapsed() || !content || !toggle || toggle.getNextSibling()) return false;

  const last = content.getLastDescendant() ?? content;
  const node = anchor.getNode();
  const size = $isElementNode(node) ? node.getChildrenSize() : node.getTextContentSize();
  if (anchor.offset !== size || (node !== last && node !== last.getParent())) return false;

  const below = $createParagraphNode();
  toggle.insertAfter(below);
  below.selectStart();
  return true;
}

export function TogglePlugin(): null {
  const [editor] = useLexicalComposerContext();

  // Handle click on toggle arrow to expand/collapse
  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement;

      // Check if clicked on toggle-title
      const toggleTitle = target.closest('.toggle-title');
      if (!toggleTitle) return;

      // Check if the click is on the arrow area (first 32px)
      const rect = toggleTitle.getBoundingClientRect();
      const clickX = event.clientX - rect.left;

      // Only toggle on arrow click (first 32px) to allow editing title text
      if (clickX > 32) return;

      event.preventDefault();
      event.stopPropagation();

      // Find the toggle container DOM element
      const container = toggleTitle.closest('.toggle-container') as HTMLElement;
      if (!container) return;

      // Search shows closed toggles without opening them. A click hides their content again.
      if (container.classList.contains(REVEALED_CLASS)) {
        container.classList.remove(REVEALED_CLASS);
        if (!container.classList.contains('toggle-container--open')) return;
      }

      editor.update(() => {
        const node = $getNearestNodeFromDOMNode(container);
        if ($isToggleContainerNode(node)) node.toggleOpen();
      });
    };

    const rootElement = editor.getRootElement();
    if (rootElement) {
      rootElement.addEventListener('click', handleClick);
      return () => {
        rootElement.removeEventListener('click', handleClick);
      };
    }
  }, [editor]);

  useEffect(() => {
    const leave = () => {
      const selection = $getSelection();
      return $isRangeSelection(selection) && ($leaveTitle(selection) || $leaveContent(selection));
    };
    const stayOnOneLine = () => {
      const selection = $getSelection();
      return $isRangeSelection(selection) && $leaveTitle(selection);
    };
    return mergeRegister(
      editor.registerCommand(INSERT_PARAGRAPH_COMMAND, leave, COMMAND_PRIORITY_LOW),
      editor.registerCommand(INSERT_LINE_BREAK_COMMAND, stayOnOneLine, COMMAND_PRIORITY_LOW)
    );
  }, [editor]);

  // Handle arrow key navigation between title and content
  useEffect(() => {
    const handleArrowDown = (event: KeyboardEvent) => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return false;
      if (!event.shiftKey && $moveBelowLastToggle(selection)) {
        event.preventDefault();
        return true;
      }

      const anchorNode = selection.anchor.getNode();

      // Check if we're in a paragraph that's inside a toggle title
      let titleNode = null;
      let node = anchorNode;
      while (node) {
        const parent = node.getParent();
        if ($isToggleTitleNode(parent)) {
          titleNode = parent;
          break;
        }
        if ($isToggleTitleNode(node)) {
          titleNode = node;
          break;
        }
        node = parent as any;
      }

      if (titleNode) {
        const containerNode = titleNode.getParent();

        if ($isToggleContainerNode(containerNode)) {
          // Open if closed
          if (!containerNode.getOpen()) {
            containerNode.setOpen(true);
          }

          // Find content node
          const children = containerNode.getChildren();
          const contentNode = children.find($isToggleContentNode);
          if (contentNode) {
            const firstChild = contentNode.getFirstChild();
            if (firstChild) {
              firstChild.selectStart();
              return true;
            }
          }
        }
      }

      return false;
    };

    const handleArrowUp = () => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return false;

      const anchorNode = selection.anchor.getNode();

      // Check if we're in a paragraph that's inside toggle content, at the start
      let contentNode = null;
      let node = anchorNode;
      while (node) {
        const parent = node.getParent();
        if ($isToggleContentNode(parent)) {
          contentNode = parent;
          break;
        }
        if ($isToggleContentNode(node)) {
          contentNode = node;
          break;
        }
        node = parent as any;
      }

      if (contentNode && selection.anchor.offset === 0) {
        const containerNode = contentNode.getParent();
        const firstContentChild = contentNode.getFirstChild();

        // Only move if we're at the very start of the first child
        if ($isToggleContainerNode(containerNode) && firstContentChild) {
          // Check if anchor is at start of first element
          const anchorTop = anchorNode.getTopLevelElement?.() || anchorNode.getParent();
          if (anchorTop === firstContentChild || anchorNode === firstContentChild) {
            // Find title node
            const children = containerNode.getChildren();
            const titleNode = children.find($isToggleTitleNode);
            if (titleNode) {
              const titleParagraph = titleNode.getFirstChild();
              if (titleParagraph) {
                titleParagraph.selectEnd();
                return true;
              }
            }
          }
        }
      }

      return false;
    };

    const removeDown = editor.registerCommand(
      KEY_ARROW_DOWN_COMMAND,
      handleArrowDown,
      COMMAND_PRIORITY_LOW
    );

    const removeUp = editor.registerCommand(
      KEY_ARROW_UP_COMMAND,
      handleArrowUp,
      COMMAND_PRIORITY_LOW
    );

    return () => {
      removeDown();
      removeUp();
    };
  }, [editor]);

  return null;
}
