/**
 * The editor inside a VS Code webview. VS Code owns the file: this sends the
 * new Markdown after each pause in typing, and applies changes made elsewhere
 * (the text editor, git checkout) as they arrive. No server is involved.
 */
import './styles.css';
import './vscode.css';
import { parserCtx } from '@milkdown/kit/core';
import type { HostMessage, WebviewMessage } from '../vscode/protocol';
import { el, toast } from './dialog';
import { createEditor, type EditorHandle } from './editor';
import { Ribbon } from './ribbon';

interface VsCodeApi {
  postMessage(message: WebviewMessage): void;
  getState(): { fullWidth?: boolean } | undefined;
  setState(state: { fullWidth?: boolean }): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

const vscode = acquireVsCodeApi();
const post = (message: WebviewMessage) => vscode.postMessage(message);

/** Pause in typing before the change is handed to VS Code. */
const EDIT_DELAY_MS = 300;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

$('app').innerHTML = `
  <div id="ribbon-slot"></div>
  <div class="rm-banner" id="banner" hidden></div>
  <main class="rm-main">
    <section class="rm-canvas" id="canvas">
      <div class="rm-page" id="page">
        <div id="editor"></div>
        <textarea id="source" class="rm-source" spellcheck="false" aria-label="Markdown source" hidden></textarea>
      </div>
    </section>
  </main>
  <footer class="rm-status"><span id="save-state" aria-live="polite"></span><span id="status-words"></span></footer>`;

const doc = {
  /** The text VS Code's document has, as far as this webview knows. */
  text: '',
  eol: '\n' as '\n' | '\r\n',
  handle: null as EditorHandle | null,
  source: false,
  /** True while applying a change from VS Code, so it is not sent back. */
  applying: false,
  /** Set by typing here. Only then is the document written back: serializing
   * an untouched document could reformat it (e.g. pad a table) and dirty the file. */
  edited: false,
  timer: undefined as number | undefined,
};

const ribbon = new Ribbon({
  editor: () => doc.handle,
  isSourceMode: () => doc.source,
  toggleSource: () => void toggleSource(),
  toggleWidth: () => {
    const fullWidth = document.body.classList.toggle('full-width');
    vscode.setState({ ...vscode.getState(), fullWidth });
  },
  saveNow,
  saveTitle: 'Save (Ctrl+S)',
  pickImage,
});
$('ribbon-slot').replaceWith(ribbon.element);
if (vscode.getState()?.fullWidth) document.body.classList.add('full-width');

const source = $<HTMLTextAreaElement>('source');

// ---- Sending edits to VS Code ---------------------------------------------

function currentText(): string {
  if (doc.source) return source.value;
  const md = doc.handle?.markdown();
  if (md === undefined) return doc.text;
  return doc.eol === '\r\n' ? md.replace(/\r?\n/g, '\r\n') : md;
}

function scheduleEdit() {
  doc.edited = true;
  window.clearTimeout(doc.timer);
  doc.timer = window.setTimeout(flush, EDIT_DELAY_MS);
  updateWordCountSoon();
}

/** Hand any pending change to VS Code now. */
function flush() {
  window.clearTimeout(doc.timer);
  doc.timer = undefined;
  if (!doc.edited) return;
  doc.edited = false;
  const text = currentText();
  if (text === doc.text) return;
  doc.text = text;
  post({ type: 'edit', text });
}

function saveNow() {
  flush();
  post({ type: 'save' });
}

window.addEventListener('blur', flush);
document.addEventListener('visibilitychange', flush);
source.addEventListener('input', scheduleEdit);

// ---- Changes from VS Code ----------------------------------------------------

/** Show text that changed outside this editor, touching only the blocks that differ. */
function applyRemote(text: string) {
  if (text === doc.text) return;
  // The change from VS Code wins over a pending edit here.
  window.clearTimeout(doc.timer);
  doc.timer = undefined;
  doc.edited = false;
  doc.text = text;
  doc.eol = text.includes('\r\n') ? '\r\n' : text.includes('\n') ? '\n' : doc.eol;
  if (doc.source) {
    const { selectionStart, selectionEnd } = source;
    source.value = text;
    source.setSelectionRange(selectionStart, selectionEnd);
  } else if (doc.handle) {
    const view = doc.handle.view();
    const next = doc.handle.editor.ctx.get(parserCtx)(text);
    const current = view.state.doc;
    const start = current.content.findDiffStart(next.content);
    if (start != null) {
      let { a: endA, b: endB } = current.content.findDiffEnd(next.content)!;
      const overlap = start - Math.min(endA, endB);
      if (overlap > 0) {
        endA += overlap;
        endB += overlap;
      }
      doc.applying = true;
      try {
        // Not added to undo: Ctrl+Z here undoes only what was typed here.
        view.dispatch(view.state.tr.replace(start, endA, next.slice(start, endB)).setMeta('addToHistory', false));
      } finally {
        doc.applying = false;
      }
    }
  }
  updateWordCount();
}

async function mountEditor(text: string) {
  await doc.handle?.destroy();
  doc.handle = null;
  const root = $('editor');
  root.innerHTML = '';
  doc.handle = await createEditor({
    root,
    markdown: text,
    uploadImage: saveImage,
    onChange: () => {
      if (!doc.applying) scheduleEdit();
    },
    onSelection: (state) => {
      ribbon.update(state);
      ribbon.followContext(state);
    },
  });
  // A change may have arrived while the editor was starting.
  if (doc.text !== text) {
    const latest = doc.text;
    doc.text = text;
    applyRemote(latest);
  }
  updateWordCount();
}

async function toggleSource() {
  flush();
  if (!doc.source) {
    doc.source = true;
    await doc.handle?.destroy();
    doc.handle = null;
    $('editor').hidden = true;
    source.value = doc.text;
    source.hidden = false;
    source.focus();
  } else {
    doc.source = false;
    source.hidden = true;
    $('editor').hidden = false;
    await mountEditor(doc.text);
    doc.handle?.view().focus();
  }
  ribbon.update(doc.handle?.view().state ?? null);
}

// ---- Pictures ----------------------------------------------------------------

let nextImageId = 1;
const pendingImages = new Map<number, { resolve: (src: string) => void; reject: (err: Error) => void }>();

/** VS Code saves the picture into an assets folder beside the document. */
async function saveImage(file: File): Promise<string> {
  const data = new Uint8Array(await file.arrayBuffer());
  try {
    return await new Promise<string>((resolve, reject) => {
      const id = nextImageId++;
      pendingImages.set(id, { resolve, reject });
      post({ type: 'image', id, name: file.name || 'image.png', data });
    });
  } catch (err) {
    toast(`Could not add picture: ${(err as Error).message}`, 'error');
    throw err;
  }
}

function pickImage(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = el('input', { type: 'file', accept: 'image/*' });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      resolve(await saveImage(file).catch(() => null));
    });
    input.click();
  });
}

// ---- Status bar --------------------------------------------------------------

let wordTimer: number | undefined;
function updateWordCountSoon() {
  window.clearTimeout(wordTimer);
  wordTimer = window.setTimeout(updateWordCount, 400);
}
function updateWordCount() {
  const text = doc.source ? source.value : (doc.handle?.view().state.doc.textContent ?? '');
  const words = text.match(/[\p{L}\p{N}]+(?:['Ã¢â‚¬â„¢-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  $('status-words').textContent = `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}`;
}

function setDirty(dirty: boolean) {
  const node = $('save-state');
  node.textContent = dirty ? 'Unsaved changes' : 'Saved';
  node.dataset.state = dirty ? 'dirty' : 'saved';
}

// ---- Keys and links ------------------------------------------------------------
//
// VS Code's webview wrapper listens on the window and forwards keys to the
// workbench and opens any clicked link. Listening on the document and stopping
// propagation keeps these keys and clicks inside the editor.

document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === 's') {
    e.preventDefault();
    e.stopPropagation();
    saveNow();
  } else if (key === 'z' || key === 'y') {
    // The editor (or the Markdown text box) has its own undo; VS Code's would run it twice.
    e.stopPropagation();
  } else if (key === 'k' && !doc.source) {
    e.preventDefault();
    e.stopPropagation();
    void ribbon.editLink();
  } else if (key === '/') {
    e.preventDefault();
    e.stopPropagation();
    void toggleSource();
  } else if (key === 'u' && !doc.source) {
    e.preventDefault();
    e.stopPropagation();
    toast('Markdown has no underline, so it would be lost when saved. Use bold or italic instead.');
  }
});

document.addEventListener('click', (e) => {
  const link = (e.target as HTMLElement).closest?.('a');
  if (!link) return;
  e.preventDefault();
  e.stopPropagation();
  const href = link.getAttribute('href');
  if (href && (e.ctrlKey || e.metaKey)) post({ type: 'openLink', href });
});

// ---- Messages from VS Code -----------------------------------------------------

window.addEventListener('message', (event: MessageEvent<HostMessage>) => {
  const message = event.data;
  switch (message.type) {
    case 'init':
      doc.text = message.text;
      doc.eol = message.eol;
      if (doc.source) source.value = message.text;
      else void mountEditor(message.text);
      break;
    case 'update':
      applyRemote(message.text);
      break;
    case 'dirty':
      setDirty(message.dirty);
      break;
    case 'imageSaved': {
      const pending = pendingImages.get(message.id);
      pendingImages.delete(message.id);
      if (message.src) pending?.resolve(message.src);
      else pending?.reject(new Error(message.error ?? 'unknown error'));
      break;
    }
    case 'probe':
      if (message.typeText && doc.handle) {
        const view = doc.handle.view();
        view.dispatch(view.state.tr.insertText(message.typeText, 1));
      }
      flush();
      post({ type: 'probeResult', id: message.id, markdown: doc.handle?.markdown() ?? '', text: doc.text, source: doc.source, colors: probeColors() });
      break;
  }
});

function probeColors() {
  const resolve = (variable: string) => {
    const probe = el('div', {});
    probe.style.color = `var(${variable})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  };
  const resolveFont = (variable: string) => {
    const probe = el('div', {});
    probe.style.fontFamily = `var(${variable})`;
    probe.style.fontSize = 'var(--vscode-editor-font-size)';
    document.body.append(probe);
    const { fontFamily, fontSize } = getComputedStyle(probe);
    probe.remove();
    return { fontFamily, fontSize };
  };
  const docStyle = getComputedStyle(document.querySelector('.rm-doc') ?? $('editor'));
  const editorFont = resolveFont('--vscode-editor-font-family');
  return {
    page: getComputedStyle($('page')).backgroundColor,
    editorBackground: resolve('--vscode-editor-background'),
    ink: getComputedStyle($('editor')).color,
    editorForeground: resolve('--vscode-editor-foreground'),
    docFont: docStyle.fontFamily,
    editorFont: editorFont.fontFamily,
    docFontSize: docStyle.fontSize,
    editorFontSize: editorFont.fontSize,
  };
}

post({ type: 'ready' });
