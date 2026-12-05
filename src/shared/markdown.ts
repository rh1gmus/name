import { Editor, defaultValueCtx, remarkStringifyOptionsCtx, rootCtx } from '@milkdown/kit/core';
import { commonmark } from '@milkdown/kit/preset/commonmark';
import { gfm } from '@milkdown/kit/preset/gfm';
import { detectStyle, stringifyOptions } from './style';

/**
 * The Markdown dialect the editor reads and writes: CommonMark plus GitHub
 * Flavored Markdown (tables, task lists, strikethrough, autolinks).
 * Both the browser editor and the round-trip tests use this.
 */
export function withMarkdown(editor: Editor): Editor {
  return editor.use(commonmark).use(gfm);
}

/** Configure an editor to load `markdown` and save it back in the same style. */
export function configureDocument(editor: Editor, root: HTMLElement, markdown: string): Editor {
  const style = detectStyle(markdown);
  return editor.config((ctx) => {
    ctx.set(rootCtx, root);
    ctx.set(defaultValueCtx, markdown);
    ctx.update(remarkStringifyOptionsCtx, (prev) => ({ ...prev, ...stringifyOptions(style) }));
  });
}

export async function createHeadlessEditor(root: HTMLElement, markdown: string): Promise<Editor> {
  const editor = configureDocument(Editor.make(), root, markdown);
  withMarkdown(editor);
  await editor.create();
  return editor;
}
