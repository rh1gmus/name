/** Thin wrappers around the local server's JSON API. */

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

export interface GitStatus {
  isRepo: boolean;
  branch?: string;
  hasRemote?: boolean;
  ahead?: number;
  behind?: number;
  files?: { path: string; status: string }[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin', headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)['content-type'] = 'application/json';
  }
  const res = await fetch(url, init);
  const type = res.headers.get('content-type') ?? '';
  const data = type.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError((data as { error?: string }).error ?? String(data), res.status);
  return data as T;
}

const q = (path: string) => encodeURIComponent(path);

export const api = {
  info: () => call<{ root: string; name: string }>('GET', '/api/info'),
  tree: () => call<TreeNode[]>('GET', '/api/tree'),
  read: (path: string) => call<FileContent>('GET', `/api/file?path=${q(path)}`),
  save: (path: string, content: string, baseMtime?: number) =>
    call<FileContent>('PUT', '/api/file', { path, content, baseMtime }),
  create: (path: string, content = '') => call<FileContent>('POST', '/api/file', { path, content }),
  remove: (path: string) => call<{ ok: true }>('DELETE', `/api/file?path=${q(path)}`),
  rename: (from: string, to: string) => call<{ path: string }>('POST', '/api/rename', { from, to }),
  mkdir: (path: string) => call<{ ok: true }>('POST', '/api/folder', { path }),
  search: (query: string) =>
    call<{ path: string; matches: { line: number; text: string }[] }[]>('GET', `/api/search?q=${q(query)}`),
  upload: (doc: string, file: File) => {
    const form = new FormData();
    form.set('file', file);
    form.set('doc', doc);
    return call<{ src: string }>('POST', '/api/upload', form);
  },
  git: {
    status: () => call<GitStatus>('GET', '/api/git/status'),
    diff: (path: string) => call<string>('GET', `/api/git/diff?path=${q(path)}`),
    init: () => call<GitStatus>('POST', '/api/git/init'),
    commit: (message: string) => call<{ commit: string }>('POST', '/api/git/commit', { message }),
    push: () => call<{ ok: true }>('POST', '/api/git/push'),
    pull: () => call<{ ok: true }>('POST', '/api/git/pull'),
  },
};
