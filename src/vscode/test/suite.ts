/**
 * Runs inside VS Code (see run.ts). Opens files in the NAME editor and checks,
 * through the real webview, that edits flow both ways and files are not
 * rewritten just by being opened.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import type { EditorSession, NameEditorProvider } from '../extension';

const root = process.env.NAME_TEST_WORKSPACE!;
let provider: NameEditorProvider;

const disk = (name: string) => readFileSync(path.join(root, name), 'utf8');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(what: string, fn: () => T | Promise<T>, timeout = 10_000): Promise<NonNullable<T>> {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(100);
  }
}

/** Rough brightness (0–255) of an "rgb(r, g, b)" colour. */
function brightness(rgb: string): number {
  const [r, g, b] = (rgb.match(/\d+/g) ?? []).map(Number);
  return (r * 299 + g * 587 + b * 114) / 1000;
}

/** Record the edits VS Code applies to a document while `fn` runs. */
async function recordChanges(document: vscode.TextDocument, fn: () => Promise<void>) {
  const changes: vscode.TextDocumentContentChangeEvent[] = [];
  const sub = vscode.workspace.onDidChangeTextDocument((e) => {
    if (e.document === document) changes.push(...e.contentChanges);
  });
  try {
    await fn();
  } finally {
    sub.dispose();
  }
  return changes;
}

/** Typing a word must replace only that word, not the whole file (which breaks undo and cursors elsewhere). */
function assertSmall(changes: readonly vscode.TextDocumentContentChangeEvent[]) {
  assert.ok(changes.length > 0, 'expected an edit');
  for (const c of changes) assert.ok(c.rangeLength <= 2 && c.text.length <= 20, `edit too large: replaced ${c.rangeLength} chars with ${JSON.stringify(c.text)}`);
}

/** Open a file in the NAME editor and wait until its editor is showing the document. */
async function open(name: string): Promise<EditorSession> {
  const uri = vscode.Uri.file(path.join(root, name));
  await vscode.commands.executeCommand('vscode.openWith', uri, 'nameMd.editor');
  const session = await waitFor(`an editor for ${name}`, () => [...provider.sessions].find((s) => s.document.uri.fsPath === uri.fsPath));
  await session.ready;
  // Generous: the very first webview in a fresh VS Code profile can be slow to start.
  await waitFor('the editor to load', async () => (await session.probe()).markdown.trim().length > 0, 30_000);
  return session;
}

const tests: [string, () => Promise<void>][] = [
  [
    'the page follows the VS Code colour theme, and changes with it',
    async () => {
      const s = await open('simple.md');
      const first = (await s.probe()).colors;
      assert.equal(first.page, first.editorBackground, 'page uses the editor background');
      assert.equal(first.ink, first.editorForeground, 'text uses the editor foreground');
      assert.equal(first.docFont, first.editorFont, 'document uses the editor font');
      assert.equal(first.docFontSize, first.editorFontSize, 'document uses the editor font size');
      const workbench = vscode.workspace.getConfiguration('workbench');
      const light = brightness(first.page) > 128;
      await workbench.update('colorTheme', light ? 'Default Dark Modern' : 'Default Light Modern', vscode.ConfigurationTarget.Global);
      try {
        const next = await waitFor('the page colour to change', async () => {
          const c = (await s.probe()).colors;
          return c.page !== first.page ? c : null;
        });
        assert.equal(next.page, next.editorBackground);
        assert.equal(next.ink, next.editorForeground);
        assert.notEqual(brightness(next.page) > 128, light, 'switched between light and dark');
      } finally {
        await workbench.update('colorTheme', undefined, vscode.ConfigurationTarget.Global);
      }
    },
  ],
  [
    'opening a file does not change it',
    async () => {
      const s = await open('simple.md');
      await sleep(1000);
      assert.equal(s.document.isDirty, false);
      assert.equal(s.document.getText(), disk('simple.md'));
      const probe = await s.probe();
      assert.match(probe.markdown, /Some \*text\* here/);
    },
  ],
  [
    'focus changes and switching tabs do not rewrite an untouched file',
    async () => {
      const s = await open('table.md');
      // A probe flushes pending edits, as blur and tab switches do.
      await s.probe();
      await vscode.commands.executeCommand('workbench.action.files.newUntitledFile');
      await sleep(500);
      await vscode.commands.executeCommand('workbench.action.previousEditor');
      await s.probe();
      await sleep(800);
      assert.equal(s.document.isDirty, false);
      assert.equal(s.document.getText(), disk('table.md'));
    },
  ],
  [
    'typing in NAME changes only that part of the document, and Ctrl+S saves it',
    async () => {
      const s = await open('simple.md');
      const before = s.document.getText();
      const expected = before.replace('# Notes', '# Hello Notes');
      const changes = await recordChanges(s.document, async () => {
        await s.probe('Hello ');
        await waitFor('the edit to reach the document', () => s.document.getText() === expected);
      });
      assertSmall(changes);
      assert.equal(s.document.isDirty, true);
      await s.document.save();
      assert.equal(disk('simple.md'), expected);
    },
  ],
  [
    'changes made elsewhere show up in NAME and are not echoed back',
    async () => {
      const s = await open('edited.md');
      const edit = new vscode.WorkspaceEdit();
      edit.insert(s.document.uri, s.document.positionAt(s.document.getText().length), '\nAdded in the text editor.\n');
      assert.ok(await vscode.workspace.applyEdit(edit));
      const expected = s.document.getText();
      await waitFor('the webview to show the change', async () => (await s.probe()).markdown.includes('Added in the text editor.'));
      await sleep(800);
      assert.equal(s.document.getText(), expected);
    },
  ],
  [
    'CRLF files keep CRLF line endings when edited',
    async () => {
      const s = await open('crlf.md');
      const changes = await recordChanges(s.document, async () => {
        await s.probe('Edited ');
        await waitFor('the edit', () => s.document.getText().includes('Edited Windows'));
        await sleep(300);
      });
      assertSmall(changes);
      const text = s.document.getText();
      assert.equal(text.replace(/\r\n/g, '').includes('\n'), false, 'no lone LF');
      assert.ok(text.includes('\r\n'));
    },
  ],
  [
    'two NAME editors on one file stay in step',
    async () => {
      const a = await open('edited.md');
      await vscode.commands.executeCommand('workbench.action.splitEditorRight');
      await waitFor('a second editor', () => [...provider.sessions].filter((s) => s.document === a.document).length === 2);
      const b = [...provider.sessions].find((s) => s.document === a.document && s !== a)!;
      await b.ready;
      await waitFor('it to load', async () => (await b.probe()).markdown.length > 0);
      await a.probe('Split ');
      await waitFor('the other editor to see it', async () => (await b.probe()).markdown.includes('Split Shared'));
    },
  ],
];

export async function run(): Promise<void> {
  const ext = vscode.extensions.getExtension('rh1gmus.name-md');
  assert.ok(ext, 'extension is installed');
  provider = ((await ext.activate()) as { provider: NameEditorProvider }).provider;
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`  ok    ${name}`);
    } catch (err) {
      failed++;
      console.error(`  FAIL  ${name}\n`, err);
    } finally {
      // Closing an unsaved editor would ask what to do and wait forever.
      await vscode.workspace.saveAll(false);
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    }
  }
  if (failed) throw new Error(`${failed} of ${tests.length} VS Code tests failed`);
  console.log(`  ${tests.length} VS Code tests passed`);
}
