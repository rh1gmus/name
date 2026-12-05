# NAME: Not Another Markdown Editor

NAME is a Word-style editor for Markdown. You format with a ribbon of buttons (Bold, Heading 2, Insert Table, Picture), like a word processor, and the file on disk stays plain `.md` that any other tool can read.

It runs as a small local server that opens in your browser and edits one folder of Markdown files.

## Features

- **Ribbon** with Home, Insert, Table and View tabs. The Table tab lights up and opens when the cursor is in a table, with buttons to add or delete rows and columns and set column alignment.
- **Honest Markdown.** Only formatting Markdown can store is offered. Underline is shown greyed out and explains why. View → Markdown shows exactly what will be saved, and you can edit it there too.
- **Your style is kept.** Opening and saving a file without edits leaves it byte for byte the same. Bullets (`-` or `*`), emphasis markers, fences and Windows line endings are detected per file and kept.
- **Pictures** pasted, dropped or inserted are saved into an `assets/` folder next to the document and linked by relative path.
- **Files pane** to create, rename, delete (into a `.name-trash/` folder) and search documents.
- **Changes pane** for Git: see changed files and their diffs, commit with a message, and push or pull if the folder has a remote. It uses the `git` already on your computer, with your own name and credentials.
- **Autosave**, plus a warning if a file is changed by another program while you have unsaved edits.

## Run it

Needs [Node.js](https://nodejs.org) 20 or newer, and Git if you want the Changes pane.

```bash
npm install
npm run build
node bin/name-md.js "C:\path\to\your\notes"
```

The server prints a link with a one-time token and opens your browser. Leave the terminal open while you edit; press Ctrl+C to stop.

Options: `--port 4317`, `--no-open`, `--token <fixed-token>`. Run `node bin/name-md.js --help` for details.

To install the `name-md` command globally from this folder: `npm install -g .`

## Use it in VS Code

The same editor is also a VS Code extension: Markdown files open in an editor tab, with no server needed. VS Code handles saving, unsaved-change markers, and Git through its own Source Control view.

```bash
npm install
npm run package:vscode
code --install-extension dist/name-md.vsix
```

Then right-click a `.md` file and choose **Open in NAME Editor**, or press the book icon at the top right of a Markdown tab. To always open Markdown in NAME, right-click a `.md` file, choose **Open With…**, then **Configure default editor for '\*.md'…**.

To work on the extension, open this folder in VS Code and press F5. A second VS Code window starts with the extension loaded from `extension/`.

## Develop

```bash
npm install
npm run dev
```

This runs the server against `./sample` and the Vite dev server. Open <http://localhost:5173/auth?token=dev>.

| Command                  | What it does                                                                                                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`               | Unit tests: Markdown round-trip corpus, style detection, server API and security                                                                                  |
| `npm run test:e2e`       | Browser tests with Playwright (run `npm run build` first)                                                                                                         |
| `npm run typecheck`      | TypeScript checks for the browser app, server and VS Code extension                                                                                               |
| `npm run build`          | Builds the browser app to `dist/client` and the server to `dist/server`                                                                                           |
| `npm run build:vscode`   | Builds the VS Code extension into `extension/dist`                                                                                                                |
| `npm run test:vscode`    | Opens VS Code with the extension and tests it end to end. Downloads a copy of VS Code into `.vscode-test/` unless `VSCODE_PATH` points at an installed `Code.exe` |
| `npm run package:vscode` | Builds `dist/name-md.vsix` for `code --install-extension`                                                                                                         |

Add a Markdown file to `test/corpus/` to make it part of the round-trip guarantee. Files named `*-messy.md` may be normalised once but must then stay stable.

## How it works

```
Browser                         Local server (Node.js, Hono)          Your folder
Ribbon + Milkdown editor  <-->  file API, image upload, Git, watcher  <-->  .md files, assets/, .git
```

- The editor is [Milkdown](https://milkdown.dev) (ProseMirror plus remark), using CommonMark and GitHub Flavored Markdown.
- In VS Code ([src/vscode](src/vscode)), a custom text editor shows the same editor in a webview ([src/client/vscode.ts](src/client/vscode.ts)). The webview sends the new Markdown after each pause in typing, and the extension applies only the changed part to VS Code's document, so undo, the text editor and Source Control see ordinary edits. Changes made elsewhere flow back the same way.
- The server listens on 127.0.0.1 only, accepts requests only for `localhost`/`127.0.0.1`, requires the token (swapped for a `SameSite=Strict` cookie), and refuses any path outside the folder, including through symlinks, and anything inside `.git`.

## Roadmap

1. Word comforts: find and replace, clean paste from Word and Google Docs, export to HTML and PDF.
2. Keep untouched blocks byte for byte even after edits elsewhere in a messy file.
3. Multi-user: real-time co-editing with Yjs, sign-in, hosted deployment.

## License

MIT
