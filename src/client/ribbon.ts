import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Bold,
  Code,
  Columns3,
  Eye,
  FileCode,
  Grid2x2X,
  Image,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link,
  List,
  ListOrdered,
  ListTodo,
  Maximize2,
  Minus,
  PanelLeft,
  Redo2,
  RemoveFormatting,
  Rows3,
  Save,
  SquareCode,
  Strikethrough,
  Table,
  TextQuote,
  Underline,
  Undo2,
  Unlink,
  createElement,
  type IconNode,
} from 'lucide';
import {
  createCodeBlockCommand,
  insertHrCommand,
  insertImageCommand,
  liftListItemCommand,
  sinkListItemCommand,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleLinkCommand,
  toggleStrongCommand,
  turnIntoTextCommand,
  updateLinkCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from '@milkdown/kit/preset/commonmark';
import {
  addColAfterCommand,
  addColBeforeCommand,
  addRowAfterCommand,
  addRowBeforeCommand,
  insertTableCommand,
  setAlignCommand,
  toggleStrikethroughCommand,
} from '@milkdown/kit/preset/gfm';
import { redoCommand, undoCommand } from '@milkdown/kit/plugin/history';
import { lift } from '@milkdown/kit/prose/commands';
import type { MarkType, Node as PMNode } from '@milkdown/kit/prose/model';
import type { EditorState } from '@milkdown/kit/prose/state';
import { deleteColumn, deleteRow, deleteTable } from '@milkdown/kit/prose/tables';
import { el, promptDialog, toast } from './dialog';
import type { EditorHandle } from './editor';

/** What the app shell provides to the ribbon. */
export interface RibbonHost {
  editor(): EditorHandle | null;
  isSourceMode(): boolean;
  toggleSource(): void;
  /** Leave out where there is no files pane (in VS Code); the button is then hidden. */
  toggleSidebar?(): void;
  toggleWidth(): void;
  saveNow(): void;
  /** Tooltip for the Save button, when saving works differently from the standalone app. */
  saveTitle?: string;
  pickImage(): Promise<string | null>;
}

interface ButtonSpec {
  id: string;
  label: string;
  icon?: IconNode;
  title: string;
  run?: () => void;
  big?: boolean;
  disabledReason?: string;
}

type Tab = 'home' | 'insert' | 'table' | 'view';

/**
 * The Word-style ribbon: tabs (Home, Insert, Table, View) of labelled
 * button groups. Every button maps to something Markdown can store.
 */
export class Ribbon {
  readonly element: HTMLElement;
  private buttons = new Map<string, HTMLButtonElement>();
  private styleSelect!: HTMLSelectElement;
  private tabButtons = new Map<Tab, HTMLButtonElement>();
  private panels = new Map<Tab, HTMLElement>();
  private current: Tab = 'home';

  constructor(private host: RibbonHost) {
    this.element = el('div', { className: 'rm-ribbon' });
    this.element.setAttribute('role', 'toolbar');
    this.element.setAttribute('aria-label', 'Formatting');
    this.build();
    this.update(null);
  }

  // ---- Commands ------------------------------------------------------------

  private ed() {
    return this.host.editor();
  }

  private run(command: { key: unknown }, payload?: unknown) {
    const e = this.ed();
    if (!e || this.host.isSourceMode()) return;
    e.run(command, payload);
    e.view().focus();
  }

  private prose(fn: (state: EditorState, dispatch: (tr: import('@milkdown/kit/prose/state').Transaction) => void) => boolean) {
    const e = this.ed();
    if (!e || this.host.isSourceMode()) return;
    const view = e.view();
    fn(view.state, view.dispatch);
    view.focus();
  }

  private setStyle(value: string) {
    if (value === 'p') this.run(turnIntoTextCommand);
    else if (value === 'code') this.run(createCodeBlockCommand);
    else this.run(wrapInHeadingCommand, Number(value.slice(1)));
  }

  private clearFormatting() {
    this.prose((state, dispatch) => {
      const { from, to, empty } = state.selection;
      if (empty) return false;
      const tr = state.tr;
      for (const mark of Object.values(state.schema.marks) as MarkType[]) {
        if (mark.name !== 'link') tr.removeMark(from, to, mark);
      }
      dispatch(tr);
      return true;
    });
  }

  /** Turn the current list into a task list, or back into a plain list. */
  private toggleTaskList() {
    const e = this.ed();
    if (!e || this.host.isSourceMode()) return;
    const view = e.view();
    let item = findAncestor(view.state, 'list_item');
    if (!item) {
      e.run(wrapInBulletListCommand);
      item = findAncestor(view.state, 'list_item');
      if (!item) return;
    }
    const list = findAncestor(view.state, 'bullet_list') ?? findAncestor(view.state, 'ordered_list');
    const makeTask = item.node.attrs.checked == null;
    const tr = view.state.tr;
    const apply = (node: PMNode, pos: number) => {
      if (node.type.name === 'list_item') tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: makeTask ? false : null });
    };
    if (list) list.node.forEach((child, offset) => apply(child, list.pos + 1 + offset));
    else apply(item.node, item.pos);
    view.dispatch(tr);
    view.focus();
  }

  async editLink() {
    const e = this.ed();
    if (!e || this.host.isSourceMode()) return;
    const view = e.view();
    const { state } = view;
    const linkType = state.schema.marks.link;
    const existing = linkAt(state, linkType);
    if (state.selection.empty && !existing) {
      toast('Select the text you want to turn into a link first.');
      return;
    }
    const result = await promptDialog(existing ? 'Edit link' : 'Insert link', [
      { name: 'href', label: 'Address', value: existing?.attrs.href ?? '', placeholder: 'https://… or other-note.md' },
      { name: 'title', label: 'Hover text (optional)', value: existing?.attrs.title ?? '' },
    ]);
    view.focus();
    if (!result) return;
    const href = result.href.trim();
    if (!href) return;
    if (existing) e.run(updateLinkCommand, { href, title: result.title || null });
    else e.run(toggleLinkCommand, { href, title: result.title || null });
  }

  private removeLink() {
    this.prose((state, dispatch) => {
      const linkType = state.schema.marks.link;
      let { from, to } = state.selection;
      if (state.selection.empty) {
        const range = markRange(state, linkType);
        if (!range) return false;
        ({ from, to } = range);
      }
      dispatch(state.tr.removeMark(from, to, linkType));
      return true;
    });
  }

  private async insertImage() {
    if (!this.ed() || this.host.isSourceMode()) return;
    const src = await this.host.pickImage();
    if (src) this.run(insertImageCommand, { src, alt: src.split('/').pop()?.replace(/\.[^.]+$/, '') ?? '' });
  }

  private async insertImageFromUrl() {
    if (!this.ed() || this.host.isSourceMode()) return;
    const r = await promptDialog('Image from address', [
      { name: 'src', label: 'Image address', placeholder: 'https://…/picture.png' },
      { name: 'alt', label: 'Description (for screen readers)' },
    ]);
    if (r?.src.trim()) this.run(insertImageCommand, { src: r.src.trim(), alt: r.alt });
  }

  // ---- Building the ribbon -----------------------------------------------

  private build() {
    const tabs = el('div', { className: 'rm-tabs' });
    tabs.setAttribute('role', 'tablist');
    const body = el('div', { className: 'rm-tab-panels' });
    const names: [Tab, string][] = [
      ['home', 'Home'],
      ['insert', 'Insert'],
      ['table', 'Table'],
      ['view', 'View'],
    ];
    for (const [tab, label] of names) {
      const b = el('button', { type: 'button', className: 'rm-tab' }, label);
      b.setAttribute('role', 'tab');
      b.addEventListener('click', () => this.showTab(tab));
      this.tabButtons.set(tab, b);
      tabs.append(b);
      const panel = el('div', { className: 'rm-panel' });
      panel.setAttribute('role', 'tabpanel');
      this.panels.set(tab, panel);
      body.append(panel);
    }
    this.element.append(tabs, body);

    this.buildHome(this.panels.get('home')!);
    this.buildInsert(this.panels.get('insert')!);
    this.buildTable(this.panels.get('table')!);
    this.buildView(this.panels.get('view')!);
    this.showTab('home');
  }

  private showTab(tab: Tab) {
    this.current = tab;
    for (const [t, b] of this.tabButtons) {
      b.classList.toggle('active', t === tab);
      b.setAttribute('aria-selected', String(t === tab));
    }
    for (const [t, p] of this.panels) p.hidden = t !== tab;
  }

  private group(panel: HTMLElement, label: string, ...items: HTMLElement[]) {
    const g = el('div', { className: 'rm-group' }, el('div', { className: 'rm-group-items' }, ...items), el('div', { className: 'rm-group-label' }, label));
    panel.append(g);
    return g;
  }

  private btn(spec: ButtonSpec): HTMLButtonElement {
    const b = el('button', { type: 'button', className: `rm-btn-ribbon${spec.big ? ' big' : ''}` });
    b.title = spec.disabledReason ?? spec.title;
    b.setAttribute('aria-label', spec.label);
    if (spec.icon) b.append(createElement(spec.icon, { width: spec.big ? 22 : 16, height: spec.big ? 22 : 16, 'stroke-width': 2 }));
    if (spec.big) b.append(el('span', {}, spec.label));
    if (spec.disabledReason) {
      b.classList.add('unsupported');
      b.setAttribute('aria-disabled', 'true');
      b.addEventListener('click', () => toast(spec.disabledReason!));
    } else if (spec.run) {
      // Keep the editor's selection when the button is pressed.
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => spec.run!());
    }
    this.buttons.set(spec.id, b);
    return b;
  }

  private row(...items: HTMLElement[]) {
    return el('div', { className: 'rm-row' }, ...items);
  }

  private buildHome(p: HTMLElement) {
    this.group(
      p,
      'Edit',
      this.btn({ id: 'save', label: 'Save', icon: Save, title: this.host.saveTitle ?? 'Save now (Ctrl+S). Changes also save automatically.', run: () => this.host.saveNow(), big: true }),
      el(
        'div',
        { className: 'rm-col' },
        this.btn({ id: 'undo', label: 'Undo', icon: Undo2, title: 'Undo (Ctrl+Z)', run: () => this.run(undoCommand) }),
        this.btn({ id: 'redo', label: 'Redo', icon: Redo2, title: 'Redo (Ctrl+Y)', run: () => this.run(redoCommand) }),
      ),
    );

    this.group(
      p,
      'Font',
      this.row(
        this.btn({ id: 'bold', label: 'Bold', icon: Bold, title: 'Bold (Ctrl+B)', run: () => this.run(toggleStrongCommand) }),
        this.btn({ id: 'italic', label: 'Italic', icon: Italic, title: 'Italic (Ctrl+I)', run: () => this.run(toggleEmphasisCommand) }),
        this.btn({
          id: 'underline',
          label: 'Underline',
          icon: Underline,
          title: 'Underline',
          disabledReason: 'Markdown has no underline, so it would be lost when saved. Use bold or italic instead.',
        }),
        this.btn({ id: 'strike', label: 'Strikethrough', icon: Strikethrough, title: 'Strikethrough (Ctrl+Alt+X)', run: () => this.run(toggleStrikethroughCommand) }),
      ),
      this.row(
        this.btn({ id: 'code', label: 'Inline code', icon: Code, title: 'Inline code (Ctrl+E)', run: () => this.run(toggleInlineCodeCommand) }),
        this.btn({ id: 'clear', label: 'Clear formatting', icon: RemoveFormatting, title: 'Clear formatting from the selection', run: () => this.clearFormatting() }),
        this.btn({ id: 'link', label: 'Link', icon: Link, title: 'Insert or edit link (Ctrl+K)', run: () => void this.editLink() }),
      ),
    );

    this.group(
      p,
      'Paragraph',
      this.row(
        this.btn({ id: 'bullet', label: 'Bullets', icon: List, title: 'Bulleted list', run: () => this.toggleList('bullet_list') }),
        this.btn({ id: 'ordered', label: 'Numbering', icon: ListOrdered, title: 'Numbered list', run: () => this.toggleList('ordered_list') }),
        this.btn({ id: 'task', label: 'Checklist', icon: ListTodo, title: 'Checklist (task list)', run: () => this.toggleTaskList() }),
      ),
      this.row(
        this.btn({ id: 'outdent', label: 'Decrease indent', icon: IndentDecrease, title: 'Decrease list level (Shift+Tab)', run: () => this.run(liftListItemCommand) }),
        this.btn({ id: 'indent', label: 'Increase indent', icon: IndentIncrease, title: 'Increase list level (Tab)', run: () => this.run(sinkListItemCommand) }),
        this.btn({ id: 'quote', label: 'Quote', icon: TextQuote, title: 'Block quote', run: () => this.toggleQuote() }),
      ),
    );

    this.styleSelect = el('select', { className: 'rm-style-select', title: 'Paragraph style' });
    this.styleSelect.setAttribute('aria-label', 'Paragraph style');
    for (const [value, label] of [
      ['p', 'Normal'],
      ['h1', 'Title (Heading 1)'],
      ['h2', 'Heading 2'],
      ['h3', 'Heading 3'],
      ['h4', 'Heading 4'],
      ['h5', 'Heading 5'],
      ['h6', 'Heading 6'],
      ['code', 'Code block'],
    ]) {
      this.styleSelect.append(el('option', { value }, label));
    }
    this.styleSelect.addEventListener('change', () => this.setStyle(this.styleSelect.value));
    const gallery = el('div', { className: 'rm-gallery' });
    for (const [value, label] of [
      ['p', 'Normal'],
      ['h1', 'Heading 1'],
      ['h2', 'Heading 2'],
      ['h3', 'Heading 3'],
    ]) {
      const b = el('button', { type: 'button', className: `rm-gallery-item style-${value}` }, label);
      b.title = `Apply ${label}`;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => this.setStyle(value));
      b.dataset.style = value;
      gallery.append(b);
    }
    this.group(p, 'Styles', el('div', { className: 'rm-col' }, gallery, this.styleSelect));
  }

  private toggleList(kind: 'bullet_list' | 'ordered_list') {
    const e = this.ed();
    if (!e || this.host.isSourceMode()) return;
    const view = e.view();
    const list = findAncestor(view.state, kind);
    if (list) {
      // Already in this kind of list: lift the items out, like Word's toggle.
      e.run(liftListItemCommand);
      while (findAncestor(view.state, kind) && e.run(liftListItemCommand)) {
        /* keep lifting nested levels */
      }
    } else {
      const other = findAncestor(view.state, kind === 'bullet_list' ? 'ordered_list' : 'bullet_list');
      if (other) {
        const type = view.state.schema.nodes[kind];
        view.dispatch(view.state.tr.setNodeMarkup(other.pos, type));
      } else e.run(kind === 'bullet_list' ? wrapInBulletListCommand : wrapInOrderedListCommand);
    }
    view.focus();
  }

  private toggleQuote() {
    const e = this.ed();
    if (!e) return;
    if (findAncestor(e.view().state, 'blockquote')) this.prose((s, d) => lift(s, d));
    else this.run(wrapInBlockquoteCommand);
  }

  private buildInsert(p: HTMLElement) {
    const tableBtn = this.btn({ id: 'insert-table', label: 'Table', icon: Table, title: 'Insert a table', big: true });
    tableBtn.addEventListener('mousedown', (e) => e.preventDefault());
    tableBtn.addEventListener('click', () => this.openTablePicker(tableBtn));
    this.group(p, 'Tables', tableBtn);
    this.group(
      p,
      'Pictures',
      this.btn({ id: 'image', label: 'Picture', icon: Image, title: 'Insert a picture from this computer. It is copied into an assets folder next to the document.', run: () => void this.insertImage(), big: true }),
      el(
        'div',
        { className: 'rm-col' },
        this.btn({ id: 'image-url', label: 'From address', icon: Link, title: 'Insert a picture from a web address', run: () => void this.insertImageFromUrl() }),
      ),
    );
    this.group(
      p,
      'Links',
      this.btn({ id: 'link-big', label: 'Link', icon: Link, title: 'Insert or edit link (Ctrl+K)', run: () => void this.editLink(), big: true }),
      el('div', { className: 'rm-col' }, this.btn({ id: 'unlink', label: 'Remove link', icon: Unlink, title: 'Remove link', run: () => this.removeLink() })),
    );
    this.group(
      p,
      'Blocks',
      this.btn({ id: 'codeblock', label: 'Code block', icon: SquareCode, title: 'Insert a code block', run: () => this.run(createCodeBlockCommand), big: true }),
      this.btn({ id: 'hr', label: 'Divider', icon: Minus, title: 'Insert a horizontal line', run: () => this.run(insertHrCommand), big: true }),
      this.btn({ id: 'quote-big', label: 'Quote', icon: TextQuote, title: 'Block quote', run: () => this.toggleQuote(), big: true }),
    );
  }

  private openTablePicker(anchor: HTMLElement) {
    document.querySelector('.rm-table-picker')?.remove();
    const MAX = 8;
    const picker = el('div', { className: 'rm-table-picker' });
    const label = el('div', { className: 'rm-table-picker-label' }, 'Insert table');
    const grid = el('div', { className: 'rm-table-grid' });
    const cells: HTMLElement[] = [];
    for (let r = 1; r <= MAX; r++) {
      for (let c = 1; c <= MAX; c++) {
        const cell = el('div', { className: 'rm-table-cell' });
        cell.dataset.r = String(r);
        cell.dataset.c = String(c);
        cells.push(cell);
        grid.append(cell);
      }
    }
    grid.addEventListener('mouseover', (e) => {
      const t = e.target as HTMLElement;
      if (!t.dataset.r) return;
      const r = Number(t.dataset.r);
      const c = Number(t.dataset.c);
      for (const cell of cells) cell.classList.toggle('on', Number(cell.dataset.r) <= r && Number(cell.dataset.c) <= c);
      label.textContent = `${c} × ${r} table (first row is the header)`;
    });
    grid.addEventListener('mousedown', (e) => e.preventDefault());
    grid.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (!t.dataset.r) return;
      close();
      this.run(insertTableCommand, { row: Number(t.dataset.r), col: Number(t.dataset.c) });
    });
    picker.append(label, grid);
    const rect = anchor.getBoundingClientRect();
    picker.style.left = `${rect.left}px`;
    picker.style.top = `${rect.bottom + 4}px`;
    document.body.append(picker);
    const close = () => {
      picker.remove();
      document.removeEventListener('mousedown', outside, true);
    };
    const outside = (e: MouseEvent) => {
      if (!picker.contains(e.target as Node)) close();
    };
    setTimeout(() => document.addEventListener('mousedown', outside, true));
  }

  private buildTable(p: HTMLElement) {
    this.group(
      p,
      'Rows & columns',
      this.row(
        this.btn({ id: 'row-above', label: 'Insert above', icon: BetweenHorizontalStart, title: 'Insert row above', run: () => this.run(addRowBeforeCommand) }),
        this.btn({ id: 'row-below', label: 'Insert below', icon: BetweenHorizontalEnd, title: 'Insert row below', run: () => this.run(addRowAfterCommand) }),
        this.btn({ id: 'col-left', label: 'Insert left', icon: BetweenVerticalStart, title: 'Insert column to the left', run: () => this.run(addColBeforeCommand) }),
        this.btn({ id: 'col-right', label: 'Insert right', icon: BetweenVerticalEnd, title: 'Insert column to the right', run: () => this.run(addColAfterCommand) }),
      ),
      this.row(
        this.btn({ id: 'row-delete', label: 'Delete row', icon: Rows3, title: 'Delete this row', run: () => this.prose(deleteRow) }),
        this.btn({ id: 'col-delete', label: 'Delete column', icon: Columns3, title: 'Delete this column', run: () => this.prose(deleteColumn) }),
        this.btn({ id: 'table-delete', label: 'Delete table', icon: Grid2x2X, title: 'Delete the whole table', run: () => this.prose(deleteTable) }),
      ),
    );
    this.group(
      p,
      'Alignment',
      this.row(
        this.btn({ id: 'align-left', label: 'Align left', icon: AlignLeft, title: 'Align column left', run: () => this.run(setAlignCommand, 'left') }),
        this.btn({ id: 'align-center', label: 'Center', icon: AlignCenter, title: 'Center column', run: () => this.run(setAlignCommand, 'center') }),
        this.btn({ id: 'align-right', label: 'Align right', icon: AlignRight, title: 'Align column right', run: () => this.run(setAlignCommand, 'right') }),
      ),
    );
    p.append(
      el(
        'div',
        { className: 'rm-note' },
        'Markdown tables align whole columns, have one header row, and cannot merge cells or hold lists. These limits keep the saved file plain Markdown.',
      ),
    );
  }

  private buildView(p: HTMLElement) {
    const toggleSidebar = this.host.toggleSidebar?.bind(this.host);
    this.group(
      p,
      'Views',
      this.btn({ id: 'source', label: 'Markdown', icon: FileCode, title: 'Show and edit the raw Markdown (Ctrl+/)', run: () => this.host.toggleSource(), big: true }),
      ...(toggleSidebar ? [this.btn({ id: 'sidebar', label: 'Files pane', icon: PanelLeft, title: 'Show or hide the files and Git pane', run: toggleSidebar, big: true })] : []),
      this.btn({ id: 'width', label: 'Page width', icon: Maximize2, title: 'Switch between page width and full width', run: () => this.host.toggleWidth(), big: true }),
    );
    p.append(el('div', { className: 'rm-note' }, el('span', {}, 'Tip: '), 'what you see is exactly what the .md file holds. Use ', createElement(Eye, { width: 12, height: 12 }), ' Markdown view to check.'));
  }

  // ---- Reflect the selection ----------------------------------------------

  /** Light up buttons for the formatting at the cursor. */
  update(state: EditorState | null) {
    const source = this.host.isSourceMode();
    this.element.classList.toggle('source-mode', source);
    this.buttons.get('source')?.classList.toggle('on', source);
    const tablePanel = this.tabButtons.get('table')!;
    if (!state || source) {
      for (const id of ['bold', 'italic', 'strike', 'code', 'bullet', 'ordered', 'task', 'quote', 'link']) this.buttons.get(id)?.classList.remove('on');
      tablePanel.classList.remove('contextual');
      return;
    }
    const s = state.schema;
    const has = (name: string) => markActive(state, s.marks[name]);
    this.set('bold', has('strong'));
    this.set('italic', has('emphasis'));
    this.set('strike', has('strike_through'));
    this.set('code', has('inlineCode'));
    this.set('link', has('link'));

    const item = findAncestor(state, 'list_item');
    const isTask = item?.node.attrs.checked != null;
    this.set('task', isTask);
    this.set('bullet', !isTask && !!findAncestor(state, 'bullet_list'));
    this.set('ordered', !!findAncestor(state, 'ordered_list'));
    this.set('quote', !!findAncestor(state, 'blockquote'));

    const parent = state.selection.$from.parent;
    const style = parent.type.name === 'heading' ? `h${parent.attrs.level}` : parent.type.name === 'code_block' ? 'code' : 'p';
    this.styleSelect.value = style;
    this.element.querySelectorAll<HTMLElement>('.rm-gallery-item').forEach((b) => b.classList.toggle('on', b.dataset.style === style));

    const inTable = !!findAncestor(state, 'table');
    tablePanel.classList.toggle('contextual', inTable);
    for (const [id, b] of this.buttons) {
      if (id.startsWith('row-') || id.startsWith('col-') || id.startsWith('align-') || id === 'table-delete') b.disabled = !inTable;
    }
    this.element.dataset.inTable = String(inTable);
  }

  /** Jump to the Table tab when the cursor enters a table, like Word's Table Design tab. */
  followContext(state: EditorState | null) {
    const inTable = !!state && !!findAncestor(state, 'table');
    if (inTable && this.current !== 'table' && !this.element.dataset.tableShown) {
      this.element.dataset.tableShown = 'true';
      this.showTab('table');
    } else if (!inTable && this.element.dataset.tableShown) {
      delete this.element.dataset.tableShown;
      if (this.current === 'table') this.showTab('home');
    }
  }

  private set(id: string, on: boolean) {
    const b = this.buttons.get(id);
    if (!b) return;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
}

function findAncestor(state: EditorState, typeName: string): { node: PMNode; pos: number } | null {
  const $from = state.selection.$from;
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    if (node.type.name === typeName) return { node, pos: $from.before(d) };
  }
  return null;
}

function markActive(state: EditorState, type: MarkType | undefined): boolean {
  if (!type) return false;
  const { from, $from, to, empty } = state.selection;
  if (empty) return !!type.isInSet(state.storedMarks ?? $from.marks());
  return state.doc.rangeHasMark(from, to, type);
}

function linkAt(state: EditorState, type: MarkType) {
  const { $from, from, to, empty } = state.selection;
  if (empty) return type.isInSet($from.marks()) ?? null;
  let found: import('@milkdown/kit/prose/model').Mark | null = null;
  state.doc.nodesBetween(from, to, (node) => {
    found = found ?? type.isInSet(node.marks) ?? null;
  });
  return found as import('@milkdown/kit/prose/model').Mark | null;
}

/** The extent of the mark of `type` around the cursor. */
function markRange(state: EditorState, type: MarkType): { from: number; to: number } | null {
  const { $from } = state.selection;
  const parent = $from.parent;
  const start = $from.parentOffset;
  let from = -1;
  let to = -1;
  let pos = 0;
  for (let i = 0; i < parent.childCount; i++) {
    const child = parent.child(i);
    const end = pos + child.nodeSize;
    if (type.isInSet(child.marks)) {
      if (from === -1) from = pos;
      to = end;
    } else if (pos >= start) break;
    else from = -1;
    pos = end;
  }
  if (from === -1 || start < from || start > to) return null;
  const base = $from.start();
  return { from: base + from, to: base + to };
}
