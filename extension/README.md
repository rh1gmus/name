# NAME: Word-style Markdown editor

Edit Markdown files in a Word-style editor with a ribbon (Home, Insert, Table, View), and keep them as plain Markdown that diffs cleanly in Git.

## Open a file in NAME

- Right-click a `.md` file in the Explorer and choose **Open in NAME Editor**.
- Or, with a Markdown file open, press the book icon at the top right of the tab.
- To make NAME the default for Markdown: right-click a `.md` file, choose **Open With…**, then **Configure default editor for '*.md'…**.

The page icon at the top right of a NAME tab opens the raw Markdown beside it. Both views stay in sync as you type in either one.

## How it behaves

- **Colours** follow your VS Code theme, light, dark or high contrast, and change when you switch themes.
- **The document is in your editor font** (`editor.fontFamily` and `editor.fontSize`), like the text editor.
- **Saving** works as for any file: Ctrl+S, or VS Code's Auto Save setting. The tab shows a dot while there are unsaved changes.
- **Git** goes through VS Code's Source Control view.
- **Pictures** you paste, drop or insert are copied into an `assets` folder beside the document and linked with a relative path.
- **Links**: Ctrl+click opens a link. Web links open in your browser, and links to other files open in VS Code.
- **Undo** (Ctrl+Z) in NAME undoes what you typed in NAME.
- Files are not changed just by opening them. Your bullet, emphasis and fence styles are kept when you edit.

Markdown can't store underline, merged table cells or text colour, so the ribbon leaves those out rather than lose them on save.
