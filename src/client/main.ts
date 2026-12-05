import './styles.css';
import { ApiError, api, type GitStatus, type TreeNode } from './api';
import { confirmDialog, el, promptDialog, showText, toast } from './dialog';
import { createEditor, type EditorHandle } from './editor';
import { Ribbon } from './ribbon';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const AUTOSAVE_MS = 1200;

/** Everything about the open document. */
const doc = {
  path: null as string | null,
  mtime: 0,
  /** Exactly what is on disk, as last loaded or saved. */
  saved: '',
  /** Line ending used by the file on disk, kept when saving. */
  eol: '\n' as '\n' | '\r\n',
  dirty: false,
  saving: null as Promise<void> | null,
  conflict: false,
  handle: null as EditorHandle | null,
  source: false,
};

let saveTimer: number | undefined;
const expanded = new Set<string>(JSON.parse(localStorage.getItem('rm-expanded') ?? '[]'));

const ribbon = new Ribbon({
  editor: () => doc.handle,
  isSourceMode: () => doc.source,
  toggleSource: () => void toggleSource(),
  toggleSidebar: () => document.body.classList.toggle('no-sidebar'),
  toggleWidth: () => {
    document.body.classList.toggle('full-width');
    localStorage.setItem('rm-full-width', String(document.body.classList.contains('full-width')));
  },
  saveNow: () => void save(),
  pickImage,
});
$('ribbon-slot').replaceWith(ribbon.element);
if (localStorage.getItem('rm-full-width') === 'true') document.body.classList.add('full-width');

// ---- Opening and saving ----------------------------------------------------

async function openFile(path: string) {
  if (path === doc.path) return;
  if (doc.dirty) await save();
  if (doc.dirty) {
    // The save failed (for example a conflict); stay on this document.
    toast('This document has unsaved changes. Resolve them before switching.', 'error');
    return;
  }
  try {
    const file = await api.read(path);
    await loadDocument(file.path, file.content, file.mtime);
    location.hash = `#/${encodeURI(file.path)}`;
    expandParents(file.path);
    renderTreeSelection();
  } catch (err) {
    toast(`Could not open ${path}: ${(err as Error).message}`, 'error');
  }
}

async function loadDocument(path: string, content: string, mtime: number, keepScroll = false) {
  const canvas = $('canvas');
  const scroll = keepScroll ? canvas.scrollTop : 0;
  await doc.handle?.destroy();
  doc.handle = null;
  Object.assign(doc, { path, mtime, saved: content, dirty: false, conflict: false, eol: content.includes('\r\n') ? '\r\n' : '\n' });
  hideBanner();

  // Relative image links resolve against the document's folder.
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
  let base = document.querySelector('base');
  if (!base) {
    base = document.createElement('base');
    document.head.prepend(base);
  }
  base.href = `/ws/${dir.split('/').map(encodeURIComponent).join('/')}`;

  $('empty').hidden = true;
  $('doc-title').textContent = path.split('/').pop() ?? path;
  $('status-path').textContent = path;
  document.title = `${path.split('/').pop()} - NAME`;

  const root = $('editor');
  root.innerHTML = '';
  if (doc.source) {
    showSource(content);
  } else {
    doc.handle = await createEditor({
      root,
      markdown: content,
      uploadImage: async (file) => (await api.upload(path, file)).src,
      onChange: () => markDirty(),
      onSelection: (state) => {
        ribbon.update(state);
        ribbon.followContext(state);
      },
    });
  }
  setSaveState('Saved');
  updateWordCount();
  canvas.scrollTop = scroll;
}

function currentContent(): string {
  if (doc.source) return $<HTMLTextAreaElement>('source').value;
  if (!doc.dirty) return doc.saved;
  const md = doc.handle?.markdown();
  if (md === undefined) return doc.saved;
  return doc.eol === '\r\n' ? md.replace(/\r?\n/g, '\r\n') : md;
}

function markDirty() {
  doc.dirty = true;
  setSaveState('Editing…');
  updateWordCountSoon();
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void save(), AUTOSAVE_MS);
}

async function save(force = false): Promise<void> {
  window.clearTimeout(saveTimer);
  if (doc.saving) await doc.saving;
  if (!doc.path || (!doc.dirty && !force)) return;
  if (doc.conflict && !force) return;
  const path = doc.path;
  const content = currentContent();
  if (content === doc.saved && !force) {
    doc.dirty = false;
    setSaveState('Saved');
    return;
  }
  setSaveState('Saving…');
  doc.saving = (async () => {
    try {
      const result = await api.save(path, content, force ? undefined : doc.mtime);
      if (doc.path !== path) return;
      doc.mtime = result.mtime;
      doc.saved = content;
      doc.conflict = false;
      // More typing may have happened while saving.
      doc.dirty = currentContent() !== content;
      setSaveState(doc.dirty ? 'Editing…' : 'Saved');
      if (doc.dirty) saveTimer = window.setTimeout(() => void save(), AUTOSAVE_MS);
      refreshGitSoon();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) showConflict();
      else {
        setSaveState('Not saved');
        toast(`Save failed: ${(err as Error).message}`, 'error');
      }
    } finally {
      doc.saving = null;
    }
  })();
  await doc.saving;
}

function setSaveState(text: string) {
  const node = $('save-state');
  node.textContent = text;
  node.dataset.state = text.replace(/[^a-z]/gi, '').toLowerCase();
}

window.addEventListener('beforeunload', (e) => {
  if (doc.dirty) {
    void save();
    e.preventDefault();
  }
});

// ---- Conflicts with edits made outside the editor ---------------------------

function showConflict() {
  doc.conflict = true;
  setSaveState('Not saved');
  showBanner('This file was changed outside the editor. Your edits are not saved yet.', [
    ['Keep my version', () => void save(true)],
    [
      'Load the version on disk',
      async () => {
        if (!doc.path) return;
        const file = await api.read(doc.path);
        await loadDocument(file.path, file.content, file.mtime, true);
      },
    ],
  ]);
}

function showBanner(message: string, actions: [string, () => void][]) {
  const banner = $('banner');
  banner.innerHTML = '';
  banner.append(el('span', {}, message));
  for (const [label, fn] of actions) {
    const b = el('button', { type: 'button', className: 'rm-btn' }, label);
    b.addEventListener('click', () => {
      hideBanner();
      fn();
    });
    banner.append(b);
  }
  banner.hidden = false;
}

function hideBanner() {
  $('banner').hidden = true;
}

async function onDiskChange(event: { type: string; path: string; mtime?: number }) {
  if (['add', 'unlink', 'addDir', 'unlinkDir'].includes(event.type)) refreshTreeSoon();
  refreshGitSoon();
  if (event.path !== doc.path) return;
  if (doc.saving) await doc.saving;
  if (event.type === 'unlink') {
    showBanner('This file was deleted or moved outside the editor.', [['Save it again here', () => void save(true)]]);
    return;
  }
  if (event.type !== 'change' || event.mtime === undefined || Math.abs(event.mtime - doc.mtime) <= 1) return;
  const file = await api.read(doc.path);
  if (file.content === doc.saved) {
    doc.mtime = file.mtime;
    return;
  }
  if (!doc.dirty) await loadDocument(file.path, file.content, file.mtime, true);
  else showConflict();
}

function listenForChanges() {
  const source = new EventSource('/api/events');
  source.addEventListener('change', (e) => void onDiskChange(JSON.parse((e as MessageEvent).data)));
}

// ---- Markdown source view ---------------------------------------------------

function showSource(content: string) {
  const ta = $<HTMLTextAreaElement>('source');
  ta.value = content;
  ta.hidden = false;
  $('editor').hidden = true;
  ta.focus();
}

async function toggleSource() {
  if (!doc.path) return;
  const ta = $<HTMLTextAreaElement>('source');
  if (!doc.source) {
    const content = currentContent();
    doc.source = true;
    await doc.handle?.destroy();
    doc.handle = null;
    showSource(content);
  } else {
    // Save the source text exactly as typed, then show it in the editor.
    await save();
    const content = ta.value;
    doc.source = false;
    ta.hidden = true;
    $('editor').hidden = false;
    const unsaved = content !== doc.saved;
    const saved = doc.saved;
    await loadDocument(doc.path, content, doc.mtime, true);
    if (unsaved) {
      doc.saved = saved;
      markDirty();
    }
  }
  ribbon.update(doc.handle?.view().state ?? null);
}

$('source').addEventListener('input', () => markDirty());

// ---- Images ----------------------------------------------------------------

function pickImage(): Promise<string | null> {
  return new Promise((resolve) => {
    if (!doc.path) return resolve(null);
    const input = el('input', { type: 'file', accept: 'image/*' });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file || !doc.path) return resolve(null);
      try {
        resolve((await api.upload(doc.path, file)).src);
      } catch (err) {
        toast(`Could not add picture: ${(err as Error).message}`, 'error');
        resolve(null);
      }
    });
    input.click();
  });
}

// ---- Word count --------------------------------------------------------------

let wordTimer: number | undefined;
function updateWordCountSoon() {
  window.clearTimeout(wordTimer);
  wordTimer = window.setTimeout(updateWordCount, 400);
}
function updateWordCount() {
  const text = doc.source ? $<HTMLTextAreaElement>('source').value : doc.handle?.view().state.doc.textContent ?? '';
  const words = text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  $('status-words').textContent = doc.path ? `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}` : '';
}

// ---- Files pane ----------------------------------------------------------------

let tree: TreeNode[] = [];

async function refreshTree() {
  try {
    tree = await api.tree();
    renderTree();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) showSignedOut();
  }
}
let treeTimer: number | undefined;
function refreshTreeSoon() {
  window.clearTimeout(treeTimer);
  treeTimer = window.setTimeout(() => void refreshTree(), 250);
}

function renderTree(filter?: Map<string, string>) {
  const root = $('tree');
  root.innerHTML = '';
  if (filter) {
    if (!filter.size) root.append(el('p', { className: 'rm-muted' }, 'No matches.'));
    for (const [path, snippet] of filter) {
      const row = el('div', { className: 'rm-tree-row file', tabIndex: 0 }, el('span', { className: 'rm-tree-name' }, path));
      if (snippet) row.append(el('div', { className: 'rm-snippet' }, snippet));
      row.dataset.path = path;
      row.addEventListener('click', () => void openFile(path));
      root.append(row);
    }
    renderTreeSelection();
    return;
  }
  if (!tree.length) root.append(el('p', { className: 'rm-muted' }, 'No Markdown files yet. Press + Doc to create one.'));
  root.append(renderNodes(tree, 0));
  renderTreeSelection();
}

function renderNodes(nodes: TreeNode[], depth: number): HTMLElement {
  const list = el('div', { className: 'rm-tree-group' });
  list.setAttribute('role', 'group');
  for (const node of nodes) {
    const row = el('div', { className: `rm-tree-row ${node.type}`, tabIndex: 0 });
    row.setAttribute('role', 'treeitem');
    row.style.paddingLeft = `${8 + depth * 14}px`;
    row.dataset.path = node.path;
    const isOpen = expanded.has(node.path);
    const twisty = el('span', { className: 'rm-twisty' }, node.type === 'dir' ? (isOpen ? '▾' : '▸') : '');
    const name = el('span', { className: 'rm-tree-name' }, node.type === 'file' ? node.name.replace(/\.(md|markdown)$/i, '') : node.name);
    const actions = el('span', { className: 'rm-tree-actions' });
    const action = (label: string, title: string, fn: () => void) => {
      const b = el('button', { type: 'button', title }, label);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        fn();
      });
      actions.append(b);
    };
    if (node.type === 'dir') action('+', 'New document in this folder', () => void newFile(node.path));
    action('✎', 'Rename', () => void renameItem(node));
    action('🗑', 'Delete', () => void deleteItem(node));
    row.append(twisty, name, actions);
    row.addEventListener('click', () => {
      if (node.type === 'file') void openFile(node.path);
      else {
        if (isOpen) expanded.delete(node.path);
        else expanded.add(node.path);
        localStorage.setItem('rm-expanded', JSON.stringify([...expanded]));
        renderTree();
      }
    });
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') row.click();
    });
    list.append(row);
    if (node.type === 'dir' && isOpen) list.append(renderNodes(node.children ?? [], depth + 1));
  }
  return list;
}

function renderTreeSelection() {
  document.querySelectorAll<HTMLElement>('.rm-tree-row').forEach((r) => r.classList.toggle('selected', r.dataset.path === doc.path));
}

function expandParents(path: string) {
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) expanded.add(parts.slice(0, i).join('/'));
  localStorage.setItem('rm-expanded', JSON.stringify([...expanded]));
  renderTree();
}

async function newFile(folder = '') {
  const r = await promptDialog('New document', [{ name: 'name', label: 'Name', placeholder: 'Meeting notes' }], 'Create');
  if (!r?.name.trim()) return;
  const name = r.name.trim();
  const path = folder ? `${folder}/${name}` : name;
  try {
    const title = name.replace(/\.(md|markdown)$/i, '');
    const file = await api.create(path, `# ${title}\n`);
    await refreshTree();
    await openFile(file.path);
  } catch (err) {
    toast((err as Error).message, 'error');
  }
}

async function newFolder() {
  const r = await promptDialog('New folder', [{ name: 'name', label: 'Folder name' }], 'Create');
  if (!r?.name.trim()) return;
  try {
    await api.mkdir(r.name.trim());
    await refreshTree();
  } catch (err) {
    toast((err as Error).message, 'error');
  }
}

async function renameItem(node: TreeNode) {
  const r = await promptDialog(`Rename ${node.type === 'dir' ? 'folder' : 'document'}`, [{ name: 'name', label: 'New name', value: node.name }], 'Rename');
  if (!r?.name.trim() || r.name.trim() === node.name) return;
  const parent = node.path.includes('/') ? node.path.slice(0, node.path.lastIndexOf('/') + 1) : '';
  let target = parent + r.name.trim();
  if (node.type === 'file' && !/\.(md|markdown)$/i.test(target)) target += '.md';
  try {
    if (doc.path === node.path || doc.path?.startsWith(`${node.path}/`)) await save();
    const { path } = await api.rename(node.path, target);
    if (doc.path === node.path) {
      doc.path = path;
      await loadDocument(path, doc.saved, doc.mtime, true);
      location.hash = `#/${encodeURI(path)}`;
    } else if (doc.path?.startsWith(`${node.path}/`)) {
      const moved = path + doc.path.slice(node.path.length);
      await loadDocument(moved, doc.saved, doc.mtime, true);
      location.hash = `#/${encodeURI(moved)}`;
    }
    await refreshTree();
  } catch (err) {
    toast((err as Error).message, 'error');
  }
}

async function deleteItem(node: TreeNode) {
  const what = node.type === 'dir' ? `the folder "${node.name}" and everything in it` : `"${node.name}"`;
  if (!(await confirmDialog('Delete?', `Move ${what} to the .name-trash folder in your workspace?`, 'Delete', true))) return;
  try {
    await api.remove(node.path);
    if (doc.path === node.path || doc.path?.startsWith(`${node.path}/`)) closeDocument();
    await refreshTree();
  } catch (err) {
    toast((err as Error).message, 'error');
  }
}

function closeDocument() {
  void doc.handle?.destroy();
  Object.assign(doc, { path: null, handle: null, dirty: false, saved: '', conflict: false });
  $('editor').innerHTML = '';
  $('empty').hidden = false;
  $('doc-title').textContent = 'No document open';
  $('status-path').textContent = '';
  setSaveState('');
  updateWordCount();
  history.replaceState(null, '', location.pathname);
}

let searchTimer: number | undefined;
$('search').addEventListener('input', () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(async () => {
    const q = $<HTMLInputElement>('search').value.trim();
    if (!q) return renderTree();
    const results = await api.search(q);
    renderTree(new Map(results.map((r) => [r.path, r.matches[0]?.text ?? ''])));
  }, 250);
});
$('new-file').addEventListener('click', () => void newFile());
$('new-folder').addEventListener('click', () => void newFolder());

// ---- Git pane ----------------------------------------------------------------

let gitTimer: number | undefined;
function refreshGitSoon() {
  window.clearTimeout(gitTimer);
  gitTimer = window.setTimeout(() => void refreshGit(), 600);
}

async function refreshGit() {
  let status: GitStatus;
  try {
    status = await api.git.status();
  } catch {
    return;
  }
  const pane = $('pane-git');
  pane.innerHTML = '';
  $('git-count').textContent = status.files?.length ? `(${status.files.length})` : '';
  if (!status.isRepo) {
    const init = el('button', { type: 'button', className: 'rm-btn rm-btn-primary' }, 'Turn on version history (git init)');
    init.addEventListener('click', async () => {
      await api.git.init();
      void refreshGit();
    });
    pane.append(el('p', { className: 'rm-muted' }, 'This folder is not a Git repository yet.'), init);
    return;
  }
  const sync = el('div', { className: 'rm-git-head' }, el('strong', {}, status.branch ?? '(no branch)'));
  if (status.hasRemote) {
    sync.append(el('span', { className: 'rm-muted' }, ` ↑${status.ahead ?? 0} ↓${status.behind ?? 0}`));
    const pull = el('button', { type: 'button', className: 'rm-btn' }, 'Pull');
    const push = el('button', { type: 'button', className: 'rm-btn' }, 'Push');
    pull.addEventListener('click', () => void gitAction('Pulled', api.git.pull));
    push.addEventListener('click', () => void gitAction('Pushed', api.git.push));
    sync.append(pull, push);
  }
  pane.append(sync);

  const files = status.files ?? [];
  if (!files.length) pane.append(el('p', { className: 'rm-muted' }, 'No changes since the last commit.'));
  const labels: Record<string, string> = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', '?': 'New' };
  for (const f of files) {
    const row = el('div', { className: 'rm-git-file', tabIndex: 0, title: 'Show changes' }, el('span', { className: `rm-git-badge s-${f.status === '?' ? 'new' : f.status}` }, f.status === '?' ? 'N' : f.status), el('span', {}, f.path));
    row.setAttribute('aria-label', `${labels[f.status] ?? f.status}: ${f.path}`);
    row.addEventListener('click', async () => showText(`Changes in ${f.path}`, (await api.git.diff(f.path)) || 'No text changes.', 'diff'));
    pane.append(row);
  }
  if (files.length) {
    const msg = el('textarea', { className: 'rm-commit-msg', placeholder: 'Describe what changed', rows: 3 });
    const commit = el('button', { type: 'button', className: 'rm-btn rm-btn-primary' }, `Commit ${files.length} ${files.length === 1 ? 'change' : 'changes'}`);
    commit.addEventListener('click', async () => {
      await save();
      if (!msg.value.trim()) {
        toast('Write a short description first.', 'error');
        msg.focus();
        return;
      }
      await gitAction('Committed', () => api.git.commit(msg.value.trim()));
    });
    pane.append(msg, commit);
  }
}

async function gitAction(done: string, fn: () => Promise<unknown>) {
  try {
    await fn();
    toast(done);
  } catch (err) {
    toast((err as Error).message, 'error');
  }
  void refreshGit();
  void refreshTree();
}

document.querySelectorAll<HTMLButtonElement>('.rm-side-tab').forEach((tab) =>
  tab.addEventListener('click', () => {
    document.querySelectorAll('.rm-side-tab').forEach((t) => t.classList.toggle('active', t === tab));
    $('pane-files').hidden = tab.dataset.pane !== 'files';
    $('pane-git').hidden = tab.dataset.pane !== 'git';
    if (tab.dataset.pane === 'git') void refreshGit();
  }),
);

// ---- Keyboard shortcuts --------------------------------------------------------

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return;
  const key = e.key.toLowerCase();
  if (key === 's') {
    e.preventDefault();
    void save();
  } else if (key === 'k' && !doc.source) {
    e.preventDefault();
    void ribbon.editLink();
  } else if (key === '/') {
    e.preventDefault();
    void toggleSource();
  } else if (key === 'u' && !doc.source) {
    e.preventDefault();
    toast('Markdown has no underline, so it would be lost when saved. Use bold or italic instead.');
  }
});

// ---- Start ---------------------------------------------------------------------

function showSignedOut() {
  $('empty').hidden = false;
  $('empty').innerHTML = '<h1>Not signed in</h1><p>Open the link printed in the terminal where NAME is running.</p>';
}

async function start() {
  try {
    const info = await api.info();
    $<HTMLElement>('pane-files').dataset.root = info.name;
    document.querySelector('.rm-brand')!.textContent = `NAME · ${info.name}`;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return showSignedOut();
    throw err;
  }
  await refreshTree();
  void refreshGit();
  listenForChanges();
  const fromHash = () => decodeURI(location.hash.replace(/^#\//, ''));
  window.addEventListener('hashchange', () => {
    if (fromHash() && fromHash() !== doc.path) void openFile(fromHash());
  });
  if (fromHash()) await openFile(fromHash());
}

void start();
