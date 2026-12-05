import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { streamSSE } from 'hono/streaming';
import { watch } from 'chokidar';
import { Git } from './git.js';
import { Workspace, WorkspaceError } from './workspace.js';

export interface AppOptions {
  root: string;
  token: string;
  /** Folder holding the built browser app (index.html and assets). */
  clientDir?: string;
  watchFiles?: boolean;
}

const COOKIE = 'name_md_token';
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.md': 'text/markdown; charset=utf-8',
};

export function createApp(opts: AppOptions) {
  const ws = new Workspace(opts.root);
  const git = new Git(ws.root);
  const app = new Hono();

  // Only answer requests addressed to this computer. Blocks DNS-rebinding
  // tricks where another website points its own domain at 127.0.0.1.
  app.use('*', async (c, next) => {
    const host = (c.req.header('host') ?? '').replace(/:\d+$/, '');
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return c.text('Forbidden host', 403);
    await next();
  });

  // Opening the printed URL (with ?token=) swaps the token for a cookie that
  // other websites cannot send (SameSite=Strict).
  app.get('/auth', (c) => {
    if (c.req.query('token') !== opts.token) return c.text('Invalid or expired link. Use the URL printed in the terminal.', 401);
    setCookie(c, COOKIE, opts.token, { httpOnly: true, sameSite: 'Strict', path: '/' });
    return c.redirect('/');
  });

  const requireToken: MiddlewareHandler = async (c, next) => {
    const supplied = getCookie(c, COOKIE) ?? c.req.header('x-name-token');
    if (supplied !== opts.token) return c.json({ error: 'Not signed in. Open the URL printed in the terminal.' }, 401);
    await next();
  };
  app.use('/api/*', requireToken);
  app.use('/ws/*', requireToken);

  app.onError((err, c) => {
    if (err instanceof WorkspaceError) return c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: err instanceof Error ? err.message : 'Unexpected error' }, 500);
  });

  // ---- Files -------------------------------------------------------------

  app.get('/api/info', (c) => c.json({ root: ws.root, name: path.basename(ws.root) }));
  app.get('/api/tree', async (c) => c.json(await ws.tree()));
  app.get('/api/file', async (c) => c.json(await ws.read(c.req.query('path') ?? '')));

  app.put('/api/file', async (c) => {
    const body = await c.req.json<{ path: string; content: string; baseMtime?: number }>();
    if (typeof body.content !== 'string') throw new WorkspaceError('Missing content');
    return c.json(await ws.write(body.path, body.content, body.baseMtime));
  });

  app.post('/api/file', async (c) => {
    const body = await c.req.json<{ path: string; content?: string }>();
    return c.json(await ws.create(body.path, body.content ?? ''));
  });

  app.delete('/api/file', async (c) => {
    await ws.remove(c.req.query('path') ?? '');
    return c.json({ ok: true });
  });

  app.post('/api/rename', async (c) => {
    const body = await c.req.json<{ from: string; to: string }>();
    return c.json({ path: await ws.rename(body.from, body.to) });
  });

  app.post('/api/folder', async (c) => {
    const body = await c.req.json<{ path: string }>();
    await ws.mkdir(body.path);
    return c.json({ ok: true });
  });

  app.get('/api/search', async (c) => c.json(await ws.search(c.req.query('q') ?? '')));

  app.post('/api/upload', async (c) => {
    const form = await c.req.formData();
    const file = form.get('file');
    const doc = form.get('doc');
    if (!(file instanceof File) || typeof doc !== 'string') throw new WorkspaceError('Expected a file and a document path');
    if (!file.type.startsWith('image/')) throw new WorkspaceError('Only images can be uploaded');
    if (file.size > MAX_UPLOAD_BYTES) throw new WorkspaceError('Images must be under 20 MB');
    const src = await ws.saveAsset(doc, file.name, new Uint8Array(await file.arrayBuffer()));
    return c.json({ src });
  });

  // Files inside the workspace (mainly images), so relative image links in a
  // document display in the editor.
  app.get('/ws/*', async (c) => {
    const rel = decodeURIComponent(c.req.path.slice('/ws/'.length));
    const abs = ws.resolve(rel);
    return sendFile(c, abs, { noSniff: true });
  });

  // ---- Git ---------------------------------------------------------------

  app.get('/api/git/status', async (c) => c.json(await git.status()));
  app.get('/api/git/diff', async (c) => c.text(await git.diff(ws.relative(ws.resolve(c.req.query('path') ?? '')))));
  app.post('/api/git/init', async (c) => {
    await git.init();
    return c.json(await git.status());
  });
  app.post('/api/git/commit', async (c) => {
    const body = await c.req.json<{ message: string }>();
    try {
      return c.json({ commit: await git.commit(body.message) });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });
  app.post('/api/git/push', async (c) => {
    try {
      await git.push();
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });
  app.post('/api/git/pull', async (c) => {
    try {
      await git.pull();
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  // ---- Live file changes (Server-Sent Events) ----------------------------

  type Listener = (event: { type: string; path: string; mtime?: number }) => void;
  const listeners = new Set<Listener>();
  if (opts.watchFiles !== false) {
    const watcher = watch(ws.root, {
      ignoreInitial: true,
      ignored: (p: string) => /(^|[/\\])(\.git|node_modules|\.name-trash)([/\\]|$)/.test(p) || p.endsWith('.tmp'),
      awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
    });
    watcher.on('all', async (type, abs) => {
      const stat = await fs.stat(abs).catch(() => null);
      const event = { type, path: ws.relative(abs), mtime: stat?.mtimeMs };
      for (const l of listeners) l(event);
    });
  }

  app.get('/api/events', (c) =>
    streamSSE(c, async (stream) => {
      const listener: Listener = (e) => void stream.writeSSE({ data: JSON.stringify(e), event: 'change' });
      listeners.add(listener);
      stream.onAbort(() => {
        listeners.delete(listener);
      });
      // Keep the connection open with a heartbeat.
      while (!stream.aborted) {
        await stream.writeSSE({ data: '', event: 'ping' });
        await stream.sleep(25_000);
      }
    }),
  );

  // ---- The browser app ---------------------------------------------------

  if (opts.clientDir) {
    const clientDir = path.resolve(opts.clientDir);
    app.get('*', async (c) => {
      const rel = c.req.path === '/' ? 'index.html' : c.req.path.slice(1);
      const abs = path.resolve(clientDir, rel);
      if (!abs.startsWith(clientDir + path.sep)) return c.notFound();
      const found = await fs.stat(abs).catch(() => null);
      return sendFile(c, found?.isFile() ? abs : path.join(clientDir, 'index.html'));
    });
  }

  return { app, workspace: ws, git };
}

async function sendFile(c: Context, abs: string, opts: { noSniff?: boolean } = {}) {
  const stat = await fs.stat(abs).catch(() => null);
  if (!stat?.isFile()) return c.notFound();
  const type = MIME[path.extname(abs).toLowerCase()] ?? 'application/octet-stream';
  const headers: Record<string, string> = { 'content-type': type, 'cache-control': 'no-cache' };
  if (opts.noSniff) {
    headers['x-content-type-options'] = 'nosniff';
    // Workspace files are shown, never run: block scripts in served SVG or HTML.
    headers['content-security-policy'] = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'";
  }
  return c.body(new Uint8Array(await fs.readFile(abs)), 200, headers);
}
