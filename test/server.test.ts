// @vitest-environment node
import { mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { createApp } from '../src/server/app';

const TOKEN = 'test-token';
let root: string;
let app: ReturnType<typeof createApp>['app'];

function req(url: string, init: RequestInit & { auth?: boolean; host?: string } = {}) {
  const headers = new Headers(init.headers);
  headers.set('host', init.host ?? '127.0.0.1:4317');
  if (init.auth !== false) headers.set('x-name-token', TOKEN);
  return app.request(url, { ...init, headers });
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'name-md-'));
  writeFileSync(path.join(root, 'note.md'), '# Hello\n');
  mkdirSync(path.join(root, 'sub'));
  writeFileSync(path.join(root, 'sub', 'deep.md'), 'Deep text\n');
  writeFileSync(path.join(root, 'ignore.txt'), 'not markdown');
  ({ app } = createApp({ root, token: TOKEN, watchFiles: false }));
});

describe('security', () => {
  test('rejects requests without the token', async () => {
    expect((await req('/api/tree', { auth: false })).status).toBe(401);
  });

  test('rejects foreign Host headers', async () => {
    expect((await req('/api/tree', { host: 'evil.example' })).status).toBe(403);
  });

  test('auth link sets a strict cookie', async () => {
    const res = await req(`/auth?token=${TOKEN}`, { auth: false });
    expect(res.status).toBe(302);
    expect(res.headers.get('set-cookie')).toMatch(/SameSite=Strict/);
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly/);
  });

  test('refuses paths that escape the folder', async () => {
    for (const p of ['../secret.md', '/../../etc/passwd', 'sub/../../x.md']) {
      const res = await req(`/api/file?path=${encodeURIComponent(p)}`);
      expect(res.status).toBe(403);
    }
  });

  test('refuses symlinks that point outside', async () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'outside-'));
    writeFileSync(path.join(outside, 'secret.md'), 'secret');
    symlinkSync(outside, path.join(root, 'link'));
    expect((await req('/api/file?path=link/secret.md')).status).toBe(403);
  });

  test('refuses the .git folder', async () => {
    mkdirSync(path.join(root, '.git'));
    writeFileSync(path.join(root, '.git', 'config'), '[core]');
    expect((await req('/api/file?path=.git/config')).status).toBe(403);
  });
});

describe('files', () => {
  test('lists only Markdown files, folders first', async () => {
    const tree = await (await req('/api/tree')).json();
    expect(tree.map((n: { name: string }) => n.name)).toEqual(['sub', 'note.md']);
    expect(tree[0].children[0].path).toBe('sub/deep.md');
  });

  test('reads and saves a file', async () => {
    const file = await (await req('/api/file?path=note.md')).json();
    expect(file.content).toBe('# Hello\n');
    const res = await req('/api/file', {
      method: 'PUT',
      body: JSON.stringify({ path: 'note.md', content: '# Changed\n', baseMtime: file.mtime }),
    });
    expect(res.status).toBe(200);
    expect(readFileSync(path.join(root, 'note.md'), 'utf8')).toBe('# Changed\n');
  });

  test('refuses to overwrite a file changed on disk', async () => {
    const file = await (await req('/api/file?path=note.md')).json();
    const res = await req('/api/file', {
      method: 'PUT',
      body: JSON.stringify({ path: 'note.md', content: 'x', baseMtime: file.mtime - 10_000 }),
    });
    expect(res.status).toBe(409);
  });

  test('creates, renames and soft-deletes', async () => {
    expect((await req('/api/file', { method: 'POST', body: JSON.stringify({ path: 'new' }) })).status).toBe(200);
    expect(existsSync(path.join(root, 'new.md'))).toBe(true);
    await req('/api/rename', { method: 'POST', body: JSON.stringify({ from: 'new.md', to: 'sub/renamed.md' }) });
    expect(existsSync(path.join(root, 'sub', 'renamed.md'))).toBe(true);
    await req('/api/file?path=sub/renamed.md', { method: 'DELETE' });
    expect(existsSync(path.join(root, 'sub', 'renamed.md'))).toBe(false);
    expect(existsSync(path.join(root, '.name-trash'))).toBe(true);
  });

  test('saves uploaded images beside the document', async () => {
    const form = new FormData();
    form.set('file', new File([new Uint8Array([137, 80, 78, 71])], 'My Shot.PNG', { type: 'image/png' }));
    form.set('doc', 'sub/deep.md');
    const { src } = await (await req('/api/upload', { method: 'POST', body: form })).json();
    expect(src).toBe('assets/my-shot.png');
    expect(existsSync(path.join(root, 'sub', 'assets', 'my-shot.png'))).toBe(true);
    const served = await req('/ws/sub/assets/my-shot.png');
    expect(served.headers.get('content-type')).toBe('image/png');
  });

  test('searches file contents', async () => {
    const results = await (await req('/api/search?q=deep')).json();
    expect(results[0].path).toBe('sub/deep.md');
  });
});

describe('git', () => {
  test('initialises, commits and reports status', async () => {
    let status = await (await req('/api/git/status')).json();
    expect(status.isRepo).toBe(false);
    await req('/api/git/init', { method: 'POST' });
    status = await (await req('/api/git/status')).json();
    expect(status.isRepo).toBe(true);
    expect(status.files.length).toBeGreaterThan(0);
    const res = await req('/api/git/commit', {
      method: 'POST',
      body: JSON.stringify({ message: 'First' }),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(200);
    status = await (await req('/api/git/status')).json();
    expect(status.files).toEqual([]);
  });
});
