import { useCallback, useEffect, useRef, useState } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $createRangeSelection, $getNodeByKey, $isTextNode, $setSelection } from 'lexical';
import { findMatches, type Match } from './findMatches';
import { REVEALED_CLASS } from './nodes/ToggleNode';

// Debounce delay in ms
const SEARCH_DEBOUNCE_MS = 150;

// The browser draws these itself (see ::highlight in styles.css), so that thousands of matches
// don't slow down the editor
function highlight(name: string, matches: Match[], priority = 0) {
  if (typeof Highlight === 'undefined') return;
  const ranges = new Highlight();
  ranges.priority = priority;
  for (const { range } of matches) ranges.add(range);
  CSS.highlights.set(name, ranges);
}

/** Show the closed toggles that this match is in, without opening them in the file */
function revealToggles(match: Match) {
  const isHidden = new Set<Element>();
  let toggle = match.range.startContainer.parentElement?.closest('.toggle-content-area')?.parentElement;
  while (toggle) {
    isHidden.add(toggle);
    toggle = toggle.parentElement?.closest('.toggle-content-area')?.parentElement;
  }
  document.querySelectorAll(`.${REVEALED_CLASS}`).forEach((element) => {
    if (!isHidden.has(element)) element.classList.remove(REVEALED_CLASS);
  });
  isHidden.forEach((element) => {
    if (!element.classList.contains('toggle-container--open')) element.classList.add(REVEALED_CLASS);
  });
}

function scrollToMatch({ range }: Match) {
  // Long lines of code scroll sideways in their block
  const element = range.startContainer.parentElement;
  const scroller = element?.closest('.editor-code');
  if (element && scroller) {
    const box = scroller.getBoundingClientRect();
    const { left, right } = range.getBoundingClientRect();
    if (left < box.left || right > box.right) scroller.scrollBy({ left: left - box.left - box.width / 2 });
  }
  const { top, bottom } = range.getBoundingClientRect();
  const margin = 80; // The search bar covers the top
  if (top >= margin && bottom <= window.innerHeight - margin / 2) return;
  window.scrollBy({ top: (top + bottom - window.innerHeight) / 2, behavior: 'smooth' });
}

export function SearchPlugin() {
  const [editor] = useLexicalComposerContext();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [searchedQuery, setSearchedQuery] = useState('');
  const [result, setResult] = useState<{ matches: Match[]; current: number }>({ matches: [], current: -1 });
  const inputRef = useRef<HTMLInputElement>(null);
  const { matches, current: currentMatchIndex } = result;

  const goTo = useCallback((matches: Match[], index: number) => {
    const current = matches.length > 0 ? (index + matches.length) % matches.length : -1;
    setResult({ matches, current });
    if (current === -1) return;
    revealToggles(matches[current]);
    scrollToMatch(matches[current]);
  }, []);

  // A new search goes to the first match
  const search = useCallback(() => {
    setSearchedQuery(query);
    goTo(findMatches(editor, query), 0);
  }, [editor, query, goTo]);

  useEffect(() => {
    if (!isOpen || query === searchedQuery) return;
    const timer = window.setTimeout(search, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [isOpen, query, searchedQuery, search]);

  const goToNextMatch = useCallback(() => {
    if (query !== searchedQuery) search();
    else goTo(matches, currentMatchIndex + 1);
  }, [query, searchedQuery, search, goTo, matches, currentMatchIndex]);

  const goToPrevMatch = useCallback(() => {
    if (query !== searchedQuery) search();
    else goTo(matches, Math.max(currentMatchIndex, 0) - 1);
  }, [query, searchedQuery, search, goTo, matches, currentMatchIndex]);

  useEffect(() => {
    highlight('search-match', matches);
    highlight('search-current', currentMatchIndex === -1 ? [] : [matches[currentMatchIndex]], 1);
  }, [matches, currentMatchIndex]);

  // Search again when the document changes, but stay where the user is
  useEffect(() => {
    if (!isOpen || !searchedQuery) return;
    let timer: number | undefined;
    const unregister = editor.registerUpdateListener(({ dirtyElements, dirtyLeaves }) => {
      if (dirtyElements.size === 0 && dirtyLeaves.size === 0) return;
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const found = findMatches(editor, searchedQuery);
        setResult(({ matches, current }) => {
          // Matches can be added or removed before the current one. Its range moves along.
          const previous = matches[current]?.range;
          const same = previous
            ? found.findIndex(({ range }) => range.compareBoundaryPoints(Range.START_TO_START, previous) >= 0)
            : 0;
          return { matches: found, current: same === -1 ? found.length - 1 : Math.min(same, found.length - 1) };
        });
      }, SEARCH_DEBOUNCE_MS);
    });
    return () => {
      clearTimeout(timer);
      unregister();
    };
  }, [editor, isOpen, searchedQuery]);

  // Close search
  const closeSearch = useCallback(() => {
    const match = matches[currentMatchIndex];
    // Continue at the match, unless the user already moved on to editing
    if (match && !editor.getRootElement()?.contains(document.activeElement)) {
      editor.update(
        () => {
          const { key, offset } = match.end;
          const node = $getNodeByKey(key);
          if (!$isTextNode(node) || node.getTextContentSize() < offset) return;
          const selection = $createRangeSelection();
          selection.anchor.set(key, offset, 'text');
          selection.focus.set(key, offset, 'text');
          $setSelection(selection);
        },
        { discrete: true, tag: 'skip-scroll-into-view' }
      );
    }
    setIsOpen(false);
    setQuery('');
    setSearchedQuery('');
    setResult({ matches: [], current: -1 });
    editor.getRootElement()?.focus({ preventScroll: true });
  }, [editor, matches, currentMatchIndex]);

  // Handle keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd+F or Ctrl+F to open search
      if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(true);
        // Focus input after render
        setTimeout(() => {
          inputRef.current?.focus();
          inputRef.current?.select();
        }, 0);
        return;
      }

      // Only handle these if search is open
      if (!isOpen) return;

      // Escape to close
      if (e.key === 'Escape') {
        e.preventDefault();
        closeSearch();
        return;
      }

      // Enter to go to next, Shift+Enter to go to previous
      if (e.key === 'Enter' && document.activeElement === inputRef.current) {
        e.preventDefault();
        if (e.shiftKey) {
          goToPrevMatch();
        } else {
          goToNextMatch();
        }
        return;
      }

      // Cmd+G or Ctrl+G for next match (even when not focused on input)
      if ((e.metaKey || e.ctrlKey) && e.key === 'g') {
        e.preventDefault();
        if (e.shiftKey) {
          goToPrevMatch();
        } else {
          goToNextMatch();
        }
        return;
      }
    };

    // Use capture phase to intercept before browser default
    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, closeSearch, goToNextMatch, goToPrevMatch]);

  if (!isOpen) return null;

  return (
    <div className="search-bar">
      <div className="search-input-wrapper">
        <svg className="search-icon" viewBox="0 0 24 24" width="16" height="16">
          <path
            fill="currentColor"
            d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"
          />
        </svg>
        <input
          ref={inputRef}
          type="text"
          className="search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search..."
          autoFocus
        />
        {query && (
          <span className="search-count">
            {matches.length > 0
              ? `${currentMatchIndex + 1} of ${matches.length}`
              : searchedQuery !== query ? '...' : 'No results'}
          </span>
        )}
      </div>
      <div className="search-buttons">
        <button
          type="button"
          className="search-nav-button"
          onClick={goToPrevMatch}
          disabled={matches.length === 0}
          title="Previous match (Shift+Enter)"
          aria-label="Previous match"
        >
          <svg viewBox="0 0 24 24" width="16" height="16">
            <path fill="currentColor" d="M7.41 15.41L12 10.83l4.59 4.58L18 14l-6-6-6 6z" />
          </svg>
        </button>
        <button
          type="button"
          className="search-nav-button"
          onClick={goToNextMatch}
          disabled={matches.length === 0}
          title="Next match (Enter)"
          aria-label="Next match"
        >
          <svg viewBox="0 0 24 24" width="16" height="16">
            <path fill="currentColor" d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z" />
          </svg>
        </button>
        <button
          type="button"
          className="search-close-button"
          onClick={closeSearch}
          title="Close (Escape)"
          aria-label="Close search"
        >
          <svg viewBox="0 0 24 24" width="16" height="16">
            <path
              fill="currentColor"
              d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
            />
          </svg>
        </button>
      </div>
    </div>
  );
}
