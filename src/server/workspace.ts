import { promises as fs, realpathSync } from 'node:fs';
import path from 'node:path';

/** Folders the editor never shows or touches. */
const HIDDEN = new Set(['.git', 'node_modules', '.name-trash']);
export const TRASH_DIR = '.name-trash';

export class WorkspaceError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

export interface TreeNode {
  name: string;
  path: string;
  type: 'file' | 'dir';
  children?: TreeNode[];
}

export interface FileContent {
  path: string;
  content: string;
  mtime: number;
}

/**
 * All file access for one workspace folder. Every path from the browser is
 * relative to the root and is checked so it cannot escape the folder.
 */
export class Workspace {
  readonly root: string;

  constructor(root: string) {
    this.root = realpathSync(path.resolve(root));
  }

  /** Resolve a browser-supplied relative path, refusing anything outside the root. */
  resolve(relPath: string): string {
    if (typeof relPath !== 'string') throw new WorkspaceError('Missing path');
    const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const abs = path.resolve(this.root, cleaned);
    if (abs !== this.root && !abs.startsWith(this.root + path.sep)) {
      throw new WorkspaceError('Path is outside the workspace', 403);
    }
    const parts = path.relative(this.root, abs).split(path.sep);
    if (parts.some((p) => HIDDEN.has(p))) throw new WorkspaceError('Path is not editable', 403);
    // Follow symlinks on the part of the path that exists, so a link cannot
    // point outside the workspace.
    let existing = abs;
    while (existing !== this.root) {
      try {
        const real = realpathSync(existing);
        if (real !== this.root && !real.startsWith(this.root + path.sep)) {
          throw new WorkspaceError('Path is outside the workspace', 403);
        }
        break;
      } catch (err) {
        if (err instanceof WorkspaceError) throw err;
        existing = path.dirname(existing);
      }
    }
    return abs;
  }

  relative(abs: string): string {
    return path.relative(this.root, abs).split(path.sep).join('/');
  }

  async tree(dir = this.root): Promise<TreeNode[]> {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const nodes: TreeNode[] = [];
    for (const entry of entries) {
      if (HIDDEN.has(entry.name) || entry.name.startsWith('.')) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        nodes.push({ name: entry.name, path: this.relative(abs), type: 'dir', children: await this.tree(abs) });
      } else if (entry.isFile() && /\.(md|markdown)$/i.test(entry.name)) {
        nodes.push({ name: entry.name, path: this.relative(abs), type: 'file' });
      }
    }
    // Folders first, then files, each alphabetically.
    return nodes.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  }

  async read(relPath: string): Promise<FileContent> {
    const abs = this.resolve(relPath);
    try {
      const [content, stat] = await Promise.all([fs.readFile(abs, 'utf8'), fs.stat(abs)]);
      return { path: this.relative(abs), content, mtime: stat.mtimeMs };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new WorkspaceError('File not found', 404);
      throw err;
    }
  }

  /**
   * Save a file. When `baseMtime` is given and the file changed on disk since
   * then, refuse with 409 so the browser can ask before overwriting.
   */
  async write(relPath: string, content: string, baseMtime?: number): Promise<FileContent> {
    const abs = this.resolve(relPath);
    if (baseMtime !== undefined) {
      const stat = await fs.stat(abs).catch(() => null);
      if (stat && Math.abs(stat.mtimeMs - baseMtime) > 1) {
        throw new WorkspaceError('The file changed on disk since it was opened', 409);
      }
    }
    await fs.mkdir(path.dirname(abs), { recursive: true });
    // Write to a temp file then rename, so a crash never leaves half a file.
    const tmp = `${abs}.${process.pid}.tmp`;
    await fs.writeFile(tmp, content, 'utf8');
    await fs.rename(tmp, abs);
    const stat = await fs.stat(abs);
    return { path: this.relative(abs), content, mtime: stat.mtimeMs };
  }

  async create(relPath: string, content = ''): Promise<FileContent> {
    let rel = relPath;
    if (!/\.(md|markdown)$/i.test(rel)) rel += '.md';
    const abs = this.resolve(rel);
    if (await exists(abs)) throw new WorkspaceError('A file with that name already exists', 409);
    return this.write(rel, content);
  }

  async mkdir(relPath: string): Promise<void> {
    const abs = this.resolve(relPath);
    if (await exists(abs)) throw new WorkspaceError('A folder with that name already exists', 409);
    await fs.mkdir(abs, { recursive: true });
  }

  async rename(from: string, to: string): Promise<string> {
    const src = this.resolve(from);
    const dest = this.resolve(to);
    if (!(await exists(src))) throw new WorkspaceError('File not found', 404);
    if (await exists(dest)) throw new WorkspaceError('Something with that name already exists', 409);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.rename(src, dest);
    return this.relative(dest);
  }

  /** Deleting moves the item into a hidden trash folder instead of erasing it. */
  async remove(relPath: string): Promise<void> {
    const abs = this.resolve(relPath);
    if (abs === this.root) throw new WorkspaceError('Cannot delete the workspace itself', 403);
    if (!(await exists(abs))) throw new WorkspaceError('File not found', 404);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(this.root, TRASH_DIR, `${stamp}-${path.basename(abs)}`);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.rename(abs, dest);
  }

  /** Save an uploaded image into an `assets` folder beside the document. */
  async saveAsset(docPath: string, fileName: string, data: Uint8Array): Promise<string> {
    const docAbs = this.resolve(docPath);
    const assetsDir = path.join(path.dirname(docAbs), 'assets');
    await fs.mkdir(assetsDir, { recursive: true });
    const ext = path.extname(fileName).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.png';
    const base =
      path
        .basename(fileName, path.extname(fileName))
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'image';
    let name = `${base}${ext}`;
    for (let i = 1; await exists(path.join(assetsDir, name)); i++) name = `${base}-${i}${ext}`;
    await fs.writeFile(path.join(assetsDir, name), data);
    return `assets/${name}`;
  }

  /** Plain-text search across Markdown files; returns up to 3 matching lines per file. */
  async search(query: string, limit = 50): Promise<{ path: string; matches: { line: number; text: string }[] }[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const results: { path: string; matches: { line: number; text: string }[] }[] = [];
    const walk = async (nodes: TreeNode[]): Promise<void> => {
      for (const node of nodes) {
        if (results.length >= limit) return;
        if (node.type === 'dir') {
          await walk(node.children ?? []);
          continue;
        }
        const { content } = await this.read(node.path);
        const matches: { line: number; text: string }[] = [];
        const nameHit = node.name.toLowerCase().includes(q);
        content.split('\n').forEach((text, i) => {
          if (matches.length < 3 && text.toLowerCase().includes(q)) matches.push({ line: i + 1, text: text.trim().slice(0, 200) });
        });
        if (nameHit || matches.length) results.push({ path: node.path, matches });
      }
    };
    await walk(await this.tree());
    return results;
  }
}

async function exists(abs: string): Promise<boolean> {
  return fs
    .access(abs)
    .then(() => true)
    .catch(() => false);
}
