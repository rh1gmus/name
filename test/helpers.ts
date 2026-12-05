import { getMarkdown } from '@milkdown/kit/utils';
import { createHeadlessEditor } from '../src/shared/markdown';

/** Load Markdown into the editor and serialize it straight back out. */
export async function roundTrip(markdown: string): Promise<string> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const editor = await createHeadlessEditor(root, markdown);
  const out = editor.action(getMarkdown());
  await editor.destroy();
  root.remove();
  return out;
}
