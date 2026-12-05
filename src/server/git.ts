import { promises as fs } from 'node:fs';
import path from 'node:path';
import { simpleGit, type SimpleGit } from 'simple-git';

export interface GitFile {
  path: string;
  /** One letter per file: M modified, A added, D deleted, R renamed, ? untracked. */
  status: string;
}

export interface GitStatus {
  isRepo: boolean;
  branch?: string;
  hasRemote?: boolean;
  ahead?: number;
  behind?: number;
  files?: GitFile[];
}

/**
 * Git operations for the workspace, using the `git` already installed on the
 * computer so the person's own identity and credentials apply.
 */
export class Git {
  private git: SimpleGit;

  constructor(private root: string) {
    this.git = simpleGit({ baseDir: root });
  }

  async isRepo(): Promise<boolean> {
    try {
      // Only count it when the workspace is the top of the repository, so a
      // folder inside some other repo is not committed to by surprise.
      const top = (await this.git.revparse(['--show-toplevel'])).trim();
      return path.resolve(top) === path.resolve(this.root);
    } catch {
      return false;
    }
  }

  async status(): Promise<GitStatus> {
    if (!(await this.isRepo())) return { isRepo: false };
    const s = await this.git.status();
    const remotes = await this.git.getRemotes();
    const files: GitFile[] = s.files
      .filter((f) => !f.path.startsWith('.name-trash/'))
      .map((f) => {
        const code = (f.index.trim() || f.working_dir.trim() || '?').charAt(0);
        return { path: f.path, status: code === '?' ? '?' : code };
      });
    return {
      isRepo: true,
      branch: s.current ?? undefined,
      hasRemote: remotes.length > 0,
      ahead: s.ahead,
      behind: s.behind,
      files,
    };
  }

  async init(): Promise<void> {
    await this.git.init();
    await this.ensureIgnore();
  }

  /** Keep the editor's trash folder out of commits. */
  private async ensureIgnore(): Promise<void> {
    const file = path.join(this.root, '.gitignore');
    const current = await fs.readFile(file, 'utf8').catch(() => '');
    if (!current.split('\n').some((l) => l.trim() === '.name-trash/')) {
      const sep = current && !current.endsWith('\n') ? '\n' : '';
      await fs.writeFile(file, `${current}${sep}.name-trash/\n`);
    }
  }

  /** Diff of one file against the last commit; untracked files show in full. */
  async diff(relPath: string): Promise<string> {
    const tracked = await this.git.raw(['ls-files', '--', relPath]).catch(() => '');
    if (!tracked.trim()) {
      const content = await fs.readFile(path.join(this.root, relPath), 'utf8').catch(() => '');
      return content
        .split('\n')
        .map((l) => `+${l}`)
        .join('\n');
    }
    const hasHead = await this.git
      .revparse(['--verify', 'HEAD'])
      .then(() => true)
      .catch(() => false);
    return this.git.diff(hasHead ? ['HEAD', '--', relPath] : ['--cached', '--', relPath]);
  }

  async commit(message: string): Promise<string> {
    if (!message.trim()) throw new Error('A commit message is required');
    await this.ensureIgnore();
    await this.git.add(['-A']);
    const result = await this.git.commit(message);
    if (!result.commit) throw new Error('Nothing to commit');
    return result.commit;
  }

  async push(): Promise<void> {
    const s = await this.git.status();
    if (s.tracking) await this.git.push();
    else await this.git.push(['-u', 'origin', s.current ?? 'main']);
  }

  async pull(): Promise<void> {
    await this.git.pull(['--ff-only']);
  }
}
