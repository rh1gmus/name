import { Editor, editorViewCtx, editorViewOptionsCtx, schemaCtx } from '@milkdown/kit/core';
import { clipboard } from '@milkdown/kit/plugin/clipboard';
import { cursor } from '@milkdown/kit/plugin/cursor';
import { history } from '@milkdown/kit/plugin/history';
import { indent } from '@milkdown/kit/plugin/indent';
import { listener } from '@milkdown/kit/plugin/listener';
import { trailing } from '@milkdown/kit/plugin/trailing';
import { upload, uploadConfig, type Uploader } from '@milkdown/kit/plugin/upload';
import type { Node as PMNode } from '@milkdown/kit/prose/model';
import type { EditorState } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { Plugin } from '@milkdown/kit/prose/state';
import { $prose, callCommand, getMarkdown } from '@milkdown/kit/utils';
import { configureDocument, withMarkdown } from '../shared/markdown';

export interface EditorHandle {
  editor: Editor;
  view(): EditorView;
  markdown(): string;
  run<T>(command: { key: unknown } & object, payload?: T): boolean;
  destroy(): Promise<void>;
}

export interface EditorOptions {
  root: HTMLElement;
  markdown: string;
  /** Upload an image file; resolves with the src to put in the Markdown. */
  uploadImage: (file: File) => Promise<string>;
  /** Called on every edit, straight away (no debounce). */
  onChange: () => void;
  onSelection: (state: EditorState) => void;
}

export async function createEditor(opts: EditorOptions): Promise<EditorHandle> {
  const uploader: Uploader = async (files, schema) => {
    const nodes: PMNode[] = [];
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue;
      const src = await opts.uploadImage(file);
      const alt = file.name.replace(/\.[^.]+$/, '');
      const node = schema.nodes.image.createAndFill({ src, alt });
      if (node) nodes.push(node);
    }
    return nodes;
  };

  const editor = configureDocument(Editor.make(), opts.root, opts.markdown).config((ctx) => {
    ctx.update(uploadConfig.key, (prev) => ({ ...prev, uploader }));
    ctx.update(editorViewOptionsCtx, (prev) => ({
      ...prev,
      attributes: { class: 'rm-doc', spellcheck: 'true', 'aria-label': 'Document' },
    }));
  });

  // Report edits and cursor moves the moment they happen, so "Saved" never
  // shows while there are unsaved edits and the ribbon tracks the cursor.
  const changeWatcher = $prose(
    () =>
      new Plugin({
        view: () => ({
          update: (view, prevState) => {
            if (!view.state.doc.eq(prevState.doc)) opts.onChange();
            if (view.state !== prevState) opts.onSelection(view.state);
          },
        }),
      }),
  );

  withMarkdown(editor).use(changeWatcher).use(history).use(listener).use(clipboard).use(cursor).use(indent).use(trailing).use(upload);
  await editor.create();

  const view = () => editor.ctx.get(editorViewCtx);
  installTaskCheckboxes(view());
  opts.onSelection(view().state);

  return {
    editor,
    view,
    markdown: () => editor.action(getMarkdown()),
    run: (command, payload) => editor.action(callCommand(command.key as never, payload as never)) as boolean,
    destroy: async () => {
      await editor.destroy();
    },
  };
}

export function schemaOf(editor: Editor) {
  return editor.ctx.get(schemaCtx);
}

/** Clicking the box drawn at the start of a task item ticks or unticks it. */
function installTaskCheckboxes(view: EditorView) {
  view.dom.addEventListener('mousedown', (event) => {
    const target = event.target as HTMLElement;
    const li = target.closest('li[data-item-type="task"]') as HTMLElement | null;
    if (!li || target !== li) return;
    // Only the gutter where the checkbox is drawn, not the text.
    const rect = li.getBoundingClientRect();
    if (event.clientX > rect.left + 4 || event.clientX < rect.left - 28) return;
    event.preventDefault();
    const pos = view.posAtDOM(li, 0) - 1;
    const node = view.state.doc.nodeAt(pos);
    if (!node || node.type.name !== 'list_item') return;
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: !node.attrs.checked }));
  });
}
