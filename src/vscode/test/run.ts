/**
 * Starts VS Code with the extension loaded and runs suite.ts inside it,
 * against a fresh folder of test files. Set VSCODE_PATH to use an installed
 * VS Code instead of downloading one into .vscode-test/.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runTests } from '@vscode/test-electron';

export const FIXTURES: Record<string, string> = {
  'simple.md': '# Notes\n\nSome *text* here.\n\n- one\n- two\n',
  'crlf.md': '# Windows\r\n\r\nLine endings stay CRLF.\r\n',
  'edited.md': '# Shared\n\nFirst paragraph.\n',
  // The serializer would pad this table, so writing it back unasked would show.
  'table.md': '# Plan\n\n| Step | Who |\n| --- | --- |\n| Beta | Docs team |\n',
};

async function main() {
  const workspace = mkdtempSync(path.join(tmpdir(), 'name-vscode-'));
  for (const [name, content] of Object.entries(FIXTURES)) writeFileSync(path.join(workspace, name), content);
  const userData = path.join(workspace, '.user-data');
  mkdirSync(userData);
  try {
    await runTests({
      vscodeExecutablePath: process.env.VSCODE_PATH || undefined,
      extensionDevelopmentPath: path.resolve(__dirname, '../..'),
      extensionTestsPath: path.resolve(__dirname, 'suite.js'),
      extensionTestsEnv: { NAME_TEST_WORKSPACE: workspace },
      launchArgs: [workspace, '--disable-extensions', '--disable-workspace-trust', '--skip-welcome', '--user-data-dir', userData],
    });
  } catch (err) {
    console.error('VS Code extension tests failed:', err);
    process.exit(1);
  }
}

void main();
