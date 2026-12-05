import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// Runs the built app (npm run build first) against a copy of ./sample.
const PORT = 4400 + Math.floor(Math.random() * 400);
const TOKEN = 'e2e-token';
let server: ChildProcess;
let root: string;

test.beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'name-e2e-'));
  cpSync('sample', root, { recursive: true });
  server = spawn('node', ['bin/name-md.js', root, '--port', String(PORT), '--token', TOKEN, '--no-open'], { stdio: 'pipe' });
  await new Promise<void>((resolve, reject) => {
    server.stdout!.on('data', (d) => String(d).includes('Open:') && resolve());
    server.on('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
});

test.afterAll(() => {
  server?.kill();
});

async function openDoc(page: Page, file: string) {
  await page.goto(`http://127.0.0.1:${PORT}/auth?token=${TOKEN}`);
  await page.goto(`http://127.0.0.1:${PORT}/#/${encodeURI(file)}`);
  await expect(page.locator('.rm-doc')).toBeVisible();
  await expect(page.locator('#save-state')).toHaveText('Saved');
}

const disk = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

async function waitSaved(page: Page) {
  await expect(page.locator('#save-state')).toHaveText('Saved', { timeout: 10_000 });
}

test('opening a file does not change it', async ({ page }) => {
  const before = disk('Welcome.md');
  await openDoc(page, 'Welcome.md');
  await page.waitForTimeout(1500);
  expect(disk('Welcome.md')).toBe(before);
});

test('ribbon formatting saves as Markdown', async ({ page }) => {
  await page.goto(`http://127.0.0.1:${PORT}/auth?token=${TOKEN}`);
  await page.getByRole('button', { name: '+ Doc' }).click();
  await page.locator('dialog input').fill('Ribbon test');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('.rm-doc h1')).toHaveText('Ribbon test');

  const docEl = page.locator('.rm-doc');
  await docEl.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Plain then ');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  await page.keyboard.type('bold');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  await page.keyboard.type(' text.');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Bullets' }).click();
  await page.keyboard.type('first');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.locator('.rm-style-select').selectOption('h2');
  await page.keyboard.type('Section');
  await waitSaved(page);
  expect(disk('Ribbon test.md')).toBe('# Ribbon test\n\nPlain then **bold** text.\n\n- first\n- second\n\n## Section\n');
});

test('insert a table from the grid and edit it with table tools', async ({ page }) => {
  await openDoc(page, 'notes/Ideas.md');
  await page.locator('.rm-doc').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: 'Insert' }).click();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  // 3 columns x 2 rows.
  await page.locator('.rm-table-cell[data-r="2"][data-c="3"]').click();
  await expect(page.locator('.rm-doc table')).toBeVisible();
  // The contextual Table tab opens.
  await expect(page.getByRole('tab', { name: 'Table' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.type('Name');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Qty');
  await page.getByRole('button', { name: 'Insert below' }).click();
  await waitSaved(page);
  const saved = disk('notes/Ideas.md');
  expect(saved).toContain('| Name | Qty |');
  expect(saved.match(/^\|/gm)?.length).toBe(4); // header, divider, two body rows
});

test('underline explains why it is not available', async ({ page }) => {
  await openDoc(page, 'Welcome.md');
  await page.getByRole('button', { name: 'Underline' }).click({ force: true });
  await expect(page.locator('#rm-toast')).toContainText('Markdown has no underline');
});

test('Markdown view shows the exact file and edits round-trip', async ({ page }) => {
  await openDoc(page, 'Welcome.md');
  const before = disk('Welcome.md');
  await page.getByRole('tab', { name: 'View' }).click();
  await page.getByRole('button', { name: 'Markdown' }).click();
  await expect(page.locator('#source')).toHaveValue(before);
  await page.locator('#source').press('Control+End');
  await page.locator('#source').pressSequentially('\nAdded in source view.\n');
  await page.getByRole('button', { name: 'Markdown' }).click();
  await expect(page.locator('.rm-doc')).toContainText('Added in source view.');
  await waitSaved(page);
  expect(disk('Welcome.md')).toBe(`${before}\nAdded in source view.\n`);
});

test('pasted image is saved into assets', async ({ page }) => {
  await openDoc(page, 'notes/Ideas.md');
  await page.locator('.rm-doc').click();
  await page.keyboard.press('Control+End');
  // 1x1 PNG
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const file = new File([bytes], 'Screen Shot.png', { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    document.querySelector('.rm-doc')!.dispatchEvent(ev);
  }, png);
  await expect(page.locator('.rm-doc img[src]')).toBeVisible();
  await waitSaved(page);
  expect(existsSync(path.join(root, 'notes/assets/screen-shot.png'))).toBe(true);
  expect(disk('notes/Ideas.md')).toContain('](assets/screen-shot.png)');
  // The image displays (loaded from the workspace).
  const loaded = await page.locator('.rm-doc img[src]').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0);
  expect(loaded).toBe(true);
});
