# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

SlashMD is a VS Code/Cursor extension that opens Markdown files in a Notion-style, block-based WYSIWYG custom editor by default while keeping files stored as plain Markdown.

## Build Commands

```bash
# Install dependencies
npm install

# Build all packages
npm run build

# Watch mode for development
npm run dev

# Lint all packages
npm run lint

# Run tests
npm run test

# Run the packaged extension in real VS Code (downloads VS Code, opens a window; CI does this too)
npm run build && npm run package && npm run e2e

# Security audit
npm run audit

# Package the extension for distribution
npm run package

# Build specific package
npm run build --workspace=packages/extension-host
npm run build --workspace=packages/webview-ui
```

## Development Workflow

1. Run `npm run dev` to start watch mode for all packages
2. Press F5 in VS Code to launch the Extension Development Host (use "Run SlashMD Extension (with build)" configuration for fresh builds)
3. Open any `.md` file to test the custom editor

## CI and Releases

- `.github/workflows/ci.yml` builds, tests and packages every pull request, and attaches the `.vsix`
- `.github/workflows/e2e.yml` installs that `.vsix` in real VS Code on Linux, Windows and macOS, including the oldest supported version and the one Cursor is based on, and checks the files on disk. CI and the release workflow both run it: **nothing is published unless it passes**. Never retry or skip a flaky test there, find out why it fails
- `.github/workflows/release.yml` publishes to the VS Code Marketplace and Open VSX. Start it with `npm run release -- bump=patch` (or `minor`, `major`), and only when the user explicitly asks for a release. It uses trusted publishing (no stored tokens). The version comes from the latest git tag; `package.json` on `main` is not bumped

## Architecture

### Monorepo Structure (npm workspaces)

- **packages/extension-host/** - VS Code extension (Node.js)
  - Registers `CustomTextEditorProvider` for `*.md` files with `priority: "default"`
  - Handles document lifecycle, messaging bridge, and asset writing
  - Built with `tsup`, outputs to `dist/extension.js`

- **packages/webview-ui/** - React UI running in webview
  - Built with React + Lexical for block editing
  - Markdown parsing via `mdast-util-from-markdown` and `mdast-util-gfm`
  - Built with `esbuild`, outputs to `dist/webview.js` and `dist/webview.css`

- **packages/shared/** - Shared TypeScript types for messaging protocol

### Data Flow

```
User ⇄ Webview (Lexical) ⇄ postMessage ⇄ Extension Host ⇄ TextDocument
              ↓                              ↓
        mdast mapper                   WorkspaceEdit
```

### Key Files

- `extension-host/src/customEditor.ts` - CustomTextEditorProvider implementation, webview initialization, message handling
- `webview-ui/src/app/App.tsx` - Main React component, state management
- `extension-host/src/documentSync.ts` - Computes the edit that makes the document match the webview's text
- `webview-ui/src/app/mapper/` - mdast ⇄ Lexical node conversion
- `webview-ui/src/app/mapper/markdownDocument.ts` - Loads and saves the whole document
- `webview-ui/src/app/sync.ts` - Keeps the editor and the file in agreement while both change
- `webview-ui/src/app/mergeText.ts` - Combines unsent typing with a change made to the file elsewhere
- `webview-ui/src/markdown/verbatim.ts` - Keeps LaTeX and wikilinks from being parsed or escaped
- `webview-ui/src/app/editor/` - Lexical config, toolbar, slash menu, drag handles
- `webview-ui/src/app/editor/nodes/` - Custom Lexical nodes (CalloutNode, ToggleNode, ImageNode, etc.)
- `e2e/test/files.test.ts` - Tests in real VS Code. Anything that involves saving, closing, undo, timing or other tools changing the file belongs here, because the other tests only imitate VS Code
- `e2e/test/editing.test.ts` - Search and toggles in real VS Code. Anything that involves the keyboard, scrolling, layout or speed belongs here
- `webview-ui/test/random.test.ts` - Random documents
- `shared/src/index.ts` - Messaging protocol types (`UIToHostMessage`, `HostToUIMessage`)

### Messaging Protocol

UI → Host messages: `UPDATE_TEXT`, `WRITE_ASSET`, `REQUEST_INIT`, `REQUEST_SETTINGS`, `FLUSHED`
Host → UI messages: `DOC_INIT`, `DOC_CHANGED`, `TEXT_ACCEPTED`, `FLUSH`, `ASSET_WRITTEN`, `SETTINGS_CHANGED`, `ERROR`

`DOC_INIT` and `DOC_CHANGED` carry a revision, and the host drops an `UPDATE_TEXT` made to an older one. The webview then merges and sends again, so neither side overwrites a change it hasn't seen. `FLUSH` asks for unsent typing before a save.

## Technical Constraints

- Requires VS Code 1.85.0+ or Cursor
- Use only stable VS Code APIs (for Cursor compatibility)
- Strict webview CSP - no remote code, all JS/CSS bundled
- Underlying file must always be plain Markdown - no sidecar state
- Never lose the user's content: opening a file must not modify it, editing one block must not rewrite the others, and Markdown that has no visual equivalent is kept as source (`RawMarkdownNode`, `createSourceBlock`). `webview-ui/test/editor.test.tsx` checks this
- The webview always works with LF text; the host handles the document's own line endings
- The webview bundle must be copied to `packages/extension-host/dist/` for packaging
