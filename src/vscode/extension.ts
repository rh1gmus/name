import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { minimalReplace } from './diff';
import type { HostMessage, WebviewMessage } from './protocol';

export const VIEW_TYPE = 'nameMd.editor';
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

export function activate(context: vscode.ExtensionContext) {
  const provider = new NameEditorProvider(context.extensionUri);
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      // Keep the editor (its undo history and scroll position) alive while its tab is hidden.
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    vscode.commands.registerCommand('nameMd.open', async (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (!target) return void vscode.window.showInformationMessage('Open a Markdown file first.');
      await vscode.commands.executeCommand('vscode.openWith', target, VIEW_TYPE);
    }),
    vscode.commands.registerCommand('nameMd.openText', async (uri?: vscode.Uri) => {
      const target = uri ?? provider.activeUri;
      if (target) await vscode.commands.executeCommand('vscode.openWith', target, 'default', vscode.ViewColumn.Beside);
    }),
  );
  // Returned for the integration tests.
  return { provider };
}

export function deactivate() {}

/** One open NAME editor tab, as the tests see it. */
export interface EditorSession {
  readonly document: vscode.TextDocument;
  readonly ready: Promise<void>;
  probe(typeText?: string): Promise<{ markdown: string; text: string; source: boolean }>;
}

/**
 * Shows a Markdown file in the NAME editor. VS Code owns the file: saving,
 * the dirty marker, file watching, and Source Control all work as for any
 * text file. The webview sends the whole new text after each pause in typing,
 * and this applies just the part that changed to the TextDocument.
 */
export class NameEditorProvider implements vscode.CustomTextEditorProvider {
  activeUri: vscode.Uri | undefined;
  readonly sessions = new Set<EditorSession>();

  constructor(private readonly extensionUri: vscode.Uri) {}

  async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    const webview = panel.webview;
    const webviewDir = vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview');
    const docDir = vscode.Uri.joinPath(document.uri, '..');
    const workspaceRoots = vscode.workspace.workspaceFolders?.map((f) => f.uri) ?? [];
    webview.options = {
      enableScripts: true,
      // Pictures may live beside the document or anywhere in the workspace.
      localResourceRoots: [webviewDir, ...(document.isUntitled ? [] : [docDir]), ...workspaceRoots],
    };
    webview.html = this.html(webview, webviewDir, document.isUntitled ? undefined : docDir);

    const post = (message: HostMessage) => void webview.postMessage(message);
    const uriString = document.uri.toString();
    /** The text this webview is known to have; changes it already has are not echoed back. */
    let known = document.getText();
    let edits = Promise.resolve();
    let markReady!: () => void;
    const ready = new Promise<void>((resolve) => (markReady = resolve));
    let probeId = 0;
    const probes = new Map<number, (r: { markdown: string; text: string; source: boolean }) => void>();

    const applyEdit = async (text: string) => {
      known = text;
      const change = minimalReplace(document.getText(), text);
      if (!change) return;
      const edit = new vscode.WorkspaceEdit();
      edit.replace(document.uri, new vscode.Range(document.positionAt(change.start), document.positionAt(change.end)), change.text);
      const ok = await vscode.workspace.applyEdit(edit);
      if (!ok) {
        void vscode.window.showWarningMessage(`NAME could not change ${vscode.workspace.asRelativePath(document.uri)}. It may be read-only.`);
      }
      // Line endings normalised, or another change landed in between: resync the webview.
      const actual = document.getText();
      if (actual !== known) {
        known = actual;
        post({ type: 'update', text: actual });
      }
    };

    const onMessage = async (message: WebviewMessage) => {
      switch (message.type) {
        case 'ready':
          known = document.getText();
          post({ type: 'init', text: known, eol: document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n' });
          post({ type: 'dirty', dirty: document.isDirty });
          markReady();
          break;
        case 'edit':
          // Apply in order, one at a time.
          edits = edits.then(() => applyEdit(message.text)).catch((err) => void vscode.window.showErrorMessage(`NAME: ${String(err)}`));
          break;
        case 'save':
          await edits;
          await document.save();
          break;
        case 'image':
          try {
            const src = await saveImage(document, message.name, toBytes(message.data));
            post({ type: 'imageSaved', id: message.id, src });
          } catch (err) {
            post({ type: 'imageSaved', id: message.id, error: err instanceof Error ? err.message : String(err) });
          }
          break;
        case 'openLink':
          await openLink(message.href, docDir);
          break;
        case 'probeResult':
          probes.get(message.id)?.({ markdown: message.markdown, text: message.text, source: message.source });
          probes.delete(message.id);
          break;
      }
    };

    const session: EditorSession = {
      document,
      ready,
      probe: (typeText) =>
        new Promise((resolve) => {
          const id = ++probeId;
          probes.set(id, resolve);
          post({ type: 'probe', id, typeText });
        }),
    };
    this.sessions.add(session);

    const disposables = [
      webview.onDidReceiveMessage((m: WebviewMessage) => void onMessage(m)),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document.uri.toString() !== uriString) return;
        if (e.contentChanges.length) {
          const text = document.getText();
          if (text !== known) {
            known = text;
            post({ type: 'update', text });
          }
        }
        post({ type: 'dirty', dirty: document.isDirty });
      }),
      vscode.workspace.onDidSaveTextDocument((d) => {
        if (d.uri.toString() === uriString) post({ type: 'dirty', dirty: false });
      }),
      panel.onDidChangeViewState(() => {
        if (panel.active) this.activeUri = document.uri;
      }),
    ];
    if (panel.active) this.activeUri = document.uri;
    panel.onDidDispose(() => {
      this.sessions.delete(session);
      if (this.activeUri?.toString() === uriString) this.activeUri = undefined;
      disposables.forEach((d) => d.dispose());
    });
  }

  private html(webview: vscode.Webview, webviewDir: vscode.Uri, docDir: vscode.Uri | undefined): string {
    const nonce = randomBytes(18).toString('base64url');
    const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(webviewDir, name)).toString();
    // Relative picture links in the document resolve against its folder.
    const base = docDir ? `<base href="${escapeAttr(`${webview.asWebviewUri(docDir).toString().replace(/\/?$/, '/')}`)}">` : '';
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} https: data: blob:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource} data:`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
${base}
<link rel="stylesheet" href="${escapeAttr(asset('webview.css'))}">
</head>
<body class="in-vscode">
<div id="app"></div>
<script type="module" nonce="${nonce}" src="${escapeAttr(asset('webview.js'))}"></script>
</body>
</html>`;
  }
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** Typed arrays normally arrive intact; older hosts send a plain object of index → byte. */
function toBytes(data: Uint8Array | Record<string, number>): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(Object.values(data));
}

/** Save a pasted or inserted picture into an `assets` folder beside the document (as the standalone app does). */
async function saveImage(document: vscode.TextDocument, fileName: string, data: Uint8Array): Promise<string> {
  if (document.isUntitled) throw new Error('Save the document first, so the picture has a folder to go in.');
  if (data.byteLength > MAX_IMAGE_BYTES) throw new Error('Pictures can be at most 20 MB.');
  const assets = vscode.Uri.joinPath(document.uri, '..', 'assets');
  await vscode.workspace.fs.createDirectory(assets);
  const dot = fileName.lastIndexOf('.');
  const ext = (dot > 0 ? fileName.slice(dot) : '').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.png';
  const base =
    (dot > 0 ? fileName.slice(0, dot) : fileName)
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'image';
  let name = `${base}${ext}`;
  for (let i = 1; await exists(vscode.Uri.joinPath(assets, name)); i++) name = `${base}-${i}${ext}`;
  await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(assets, name), data);
  return `assets/${name}`;
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

/** Ctrl+click on a link: web and mail links open outside, relative links open in VS Code. */
async function openLink(href: string, docDir: vscode.Uri) {
  const link = href.trim();
  if (/^(https?:|mailto:)/i.test(link)) {
    await vscode.env.openExternal(vscode.Uri.parse(link));
    return;
  }
  if (!link || link.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(link)) return;
  let path = link.split('#')[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    /* use it as written */
  }
  await vscode.commands.executeCommand('vscode.open', vscode.Uri.joinPath(docDir, path));
}
