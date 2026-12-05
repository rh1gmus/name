/** Small in-page dialogs, used instead of the browser's blocking prompt(). */

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node: HTMLElementTagNameMap[K] = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

interface Field {
  name: string;
  label: string;
  value?: string;
  placeholder?: string;
}

/** Show a form with text fields; resolves with the values, or null if cancelled. */
export function promptDialog(title: string, fields: Field[], okLabel = 'OK'): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    const dialog = el('dialog', { className: 'rm-dialog' });
    const form = el('form', { method: 'dialog' });
    form.append(el('h2', {}, title));
    const inputs: HTMLInputElement[] = [];
    for (const f of fields) {
      const input = el('input', { name: f.name, value: f.value ?? '', placeholder: f.placeholder ?? '', type: 'text' });
      inputs.push(input);
      form.append(el('label', {}, el('span', {}, f.label), input));
    }
    const cancel = el('button', { type: 'button', className: 'rm-btn' }, 'Cancel');
    const ok = el('button', { type: 'submit', className: 'rm-btn rm-btn-primary' }, okLabel);
    form.append(el('div', { className: 'rm-dialog-actions' }, cancel, ok));
    dialog.append(form);
    document.body.append(dialog);

    const finish = (value: Record<string, string> | null) => {
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    cancel.addEventListener('click', () => finish(null));
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      finish(null);
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      finish(Object.fromEntries(inputs.map((i) => [i.name, i.value])));
    });
    dialog.showModal();
    inputs[0]?.select();
  });
}

/** Yes/no question; resolves true when confirmed. */
export function confirmDialog(title: string, message: string, okLabel = 'OK', danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = el('dialog', { className: 'rm-dialog' });
    const cancel = el('button', { type: 'button', className: 'rm-btn' }, 'Cancel');
    const ok = el('button', { type: 'button', className: `rm-btn ${danger ? 'rm-btn-danger' : 'rm-btn-primary'}` }, okLabel);
    dialog.append(el('h2', {}, title), el('p', {}, message), el('div', { className: 'rm-dialog-actions' }, cancel, ok));
    document.body.append(dialog);
    const finish = (v: boolean) => {
      dialog.close();
      dialog.remove();
      resolve(v);
    };
    cancel.addEventListener('click', () => finish(false));
    ok.addEventListener('click', () => finish(true));
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      finish(false);
    });
    dialog.showModal();
    ok.focus();
  });
}

/** Read-only text viewer, used for Git diffs. */
export function showText(title: string, text: string, kind: 'diff' | 'plain' = 'plain') {
  const dialog = el('dialog', { className: 'rm-dialog rm-dialog-wide' });
  const pre = el('pre', { className: 'rm-pre' });
  if (kind === 'diff') {
    for (const line of text.split('\n')) {
      const cls = line.startsWith('+') && !line.startsWith('+++') ? 'add' : line.startsWith('-') && !line.startsWith('---') ? 'del' : line.startsWith('@@') ? 'hunk' : '';
      pre.append(el('span', { className: cls }, line + '\n'));
    }
  } else pre.textContent = text;
  const close = el('button', { type: 'button', className: 'rm-btn rm-btn-primary' }, 'Close');
  dialog.append(el('h2', {}, title), pre, el('div', { className: 'rm-dialog-actions' }, close));
  document.body.append(dialog);
  close.addEventListener('click', () => {
    dialog.close();
    dialog.remove();
  });
  dialog.addEventListener('close', () => dialog.remove());
  dialog.showModal();
}

let toastTimer: number | undefined;
/** A short message at the bottom of the window. */
export function toast(message: string, kind: 'info' | 'error' = 'info') {
  let node = document.getElementById('rm-toast');
  if (!node) {
    node = el('div', { id: 'rm-toast' });
    node.setAttribute('role', 'status');
    document.body.append(node);
  }
  node.textContent = message;
  node.className = `show ${kind}`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => node?.classList.remove('show'), 3500);
}

export { el };
