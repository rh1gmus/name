<h1 align="center">NAME</h1>

<p align="center">
  <strong>Not Another Markdown Editor.</strong><br>
  A Word-style editor for Markdown, in VS Code or your browser. You format with a ribbon. Git sees plain <code>.md</code>.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="VS Code Marketplace: coming soon" src="https://img.shields.io/badge/VS%20Code%20Marketplace-coming%20soon-lightgrey?logo=visualstudiocode">
  <img alt="Node.js 20 or newer" src="https://img.shields.io/badge/node-%E2%89%A520-339933?logo=nodedotjs&logoColor=white">
</p>

![NAME open in VS Code with the dark theme: the Word-style editor on the left, the Markdown it writes on the right](docs/images/vscode-dark.png)

> [!NOTE]
> **NAME is not on the VS Code Marketplace yet.** Publishing is in progress. Until then, build the extension from this repo and install the `.vsix` file. It takes a minute: see [Install in VS Code](#install-in-vs-code).

## Why NAME

Markdown is a good format to keep documents in: readable anywhere, easy to diff, easy to review. It's not always easy to write in, especially for people who aren't developers. NAME lets them write the way they would in Word, with Bold, Heading 2, Insert Table and Picture on a ribbon, and still saves clean Markdown that the rest of your tools read and diff normally.

## Features

- **Word-style ribbon.** Home, Insert, Table and View tabs. The Table tab opens by itself when the cursor is in a table, with buttons to add and delete rows and columns and set column alignment.
- **Honest Markdown.** The ribbon only offers formatting that Markdown can store. Underline is greyed out and explains why. View → Markdown shows exactly what will be saved, and you can edit it there too.
- **Your file stays your file.** Opening a file never changes it. Bullet style (`-` or `*`), emphasis markers, code fences and Windows line endings are detected per file and kept when you edit.
- **Pictures** you paste, drop or insert are copied into an `assets/` folder beside the document and linked with a relative path.
- **Git friendly.** In VS Code, changes show up in Source Control like any other edit. The browser app has its own Changes pane for diffs, commits, push and pull.

### In VS Code

- Opens `.md` files in a normal editor tab. You can split it or put it beside the raw Markdown, and both stay in sync as you type in either.
- Uses your colour theme, light, dark or high contrast, and your editor font.
- Saving, unsaved-change markers, Auto Save, undo and Source Control all work as they do for any file.
- No server: the editor talks to VS Code directly.

![NAME in VS Code with the light theme, with the edited file listed in Source Control](docs/images/vscode-light.png)

### In the browser

A small local server opens a folder of Markdown files in your browser, with a Files pane (create, rename, search, delete to a `.name-trash/` folder), a Changes pane for Git, and autosave.

![The standalone browser app: Files pane on the left, the Word-style editor on a white page](docs/images/browser-app.png)

## Install in VS Code

You need [Node.js](https://nodejs.org) 20 or newer and [VS Code](https://code.visualstudio.com) 1.100 or newer.

```bash
git clone https://github.com/rh1gmus/name.git
cd name
npm install
npm run package:vscode
code --install-extension dist/name-md.vsix
```

Then:

| To | Do this |
| --- | --- |
| Open a file in NAME | Right-click a `.md` file and choose **Open in NAME Editor**, or click the book icon at the top right of a Markdown tab |
| See the Markdown beside it | Click the page icon at the top right of a NAME tab |
| Make NAME the default for Markdown | Right-click a `.md` file → **Open With…** → **Configure default editor for '\*.md'…** |
| Open a link | Ctrl+click it (Cmd+click on macOS) |

## Run in the browser

```bash
git clone https://github.com/rh1gmus/name.git
cd name
npm install
npm run build
node bin/name-md.js "path/to/your/notes"
```

The server prints a link with a one-time token and opens your browser. Leave the terminal open while you edit, and press Ctrl+C to stop. It listens on `127.0.0.1` only.

Options: `--port 4317`, `--no-open`, `--token <fixed-token>`. Run `node bin/name-md.js --help` for details. To install the `name-md` command globally from the repo folder: `npm install -g .`

## What Markdown can't store

NAME leaves these out rather than lose them when you save:

- Underline, text colour and font changes
- Merged table cells, more than one header row, and lists inside tables
- Page layout: margins, page breaks, headers and footers

## Develop

```bash
npm install
npm run dev        # browser app against ./sample, at http://localhost:5173/auth?token=dev
```

To work on the extension, open the repo in VS Code and press **F5**. A second VS Code window starts with the extension loaded.

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests: Markdown round-trip corpus, style detection, server API and security |
| `npm run test:e2e` | Browser tests with Playwright (run `npm run build` first) |
| `npm run test:vscode` | Starts VS Code with the extension and tests it end to end. Downloads VS Code into `.vscode-test/` unless `VSCODE_PATH` points at an installed copy |
| `npm run typecheck` | TypeScript checks for the browser app, server and extension |
| `npm run build` | Builds the browser app and server into `dist/` |
| `npm run package:vscode` | Builds the extension into `dist/name-md.vsix` |

Add a Markdown file to `test/corpus/` to make it part of the round-trip guarantee. Files named `*-messy.md` may be normalised once but must then stay stable.

## How it works

```
VS Code                                   Browser
┌──────────────────────────────┐          ┌──────────────────────────────┐
│ Webview: ribbon + Milkdown   │          │ Ribbon + Milkdown            │
│        ▲ messages ▼          │          │        ▲ HTTP ▼              │
│ Extension: custom editor     │          │ Local server (Node, Hono)    │
│        ▲ ▼                   │          │        ▲ ▼                   │
│ VS Code document, Git        │          │ Your folder, git             │
└──────────────────────────────┘          └──────────────────────────────┘
```

- The editor is [Milkdown](https://milkdown.dev) (ProseMirror plus remark), with CommonMark and GitHub Flavored Markdown. Both versions share it: see [src/client](src/client).
- **In VS Code** ([src/vscode](src/vscode)), a custom text editor hosts the editor in a webview. After each pause in typing, the webview sends the new Markdown. The extension applies only the changed range to VS Code's document, so undo, the text editor and Source Control see ordinary edits. Changes made elsewhere flow back the same way.
- **In the browser** ([src/server](src/server)), the server accepts requests only for `localhost`/`127.0.0.1`, requires the token (swapped for a `SameSite=Strict` cookie), and refuses any path outside the folder, including through symlinks, and anything inside `.git`.

## Roadmap

1. **Publish to the VS Code Marketplace** (in progress), so installing is one click.
2. Word comforts: find and replace, clean paste from Word and Google Docs, export to HTML and PDF.
3. Keep untouched blocks byte for byte even after edits elsewhere in a messy file.
4. Multi-user: real-time co-editing with Yjs, sign-in, hosted deployment.

Issues and pull requests are welcome.

## License

[MIT](LICENSE)
