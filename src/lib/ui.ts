import { gsap } from 'gsap';
import { t } from './i18n';

export interface Action<T extends string> {
  id: T;
  label: string;
  variant?: 'primary' | 'danger' | 'ghost';
}

/**
 * Shows the shared <dialog id="app-dialog">. `body` may contain form fields;
 * read them from the returned `root` after it resolves.
 */
export function ask<T extends string>(opts: {
  title: string;
  body?: string | Node;
  actions: Action<T>[];
  beforeClose?: (action: T, root: HTMLElement) => boolean;
}): Promise<{ action: T | null; root: HTMLElement }> {
  const dlg = document.getElementById('app-dialog') as HTMLDialogElement;
  const root = dlg.querySelector<HTMLElement>('.dialog-body')!;
  dlg.querySelector('.dialog-title')!.textContent = opts.title;
  root.replaceChildren();
  if (typeof opts.body === 'string') {
    const p = document.createElement('p');
    p.textContent = opts.body;
    root.append(p);
  } else if (opts.body) root.append(opts.body);

  const bar = dlg.querySelector<HTMLElement>('.dialog-actions')!;
  bar.replaceChildren(
    ...opts.actions.map((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn ${a.variant ?? 'ghost'}`;
      b.textContent = a.label;
      b.dataset.action = a.id;
      return b;
    }),
  );

  return new Promise((resolve) => {
    const done = (action: T | null) => {
      bar.onclick = null;
      dlg.oncancel = null;
      dlg.close();
      resolve({ action, root });
    };
    bar.onclick = (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-action]')?.dataset.action as T | undefined;
      if (!id) return;
      if (opts.beforeClose && !opts.beforeClose(id, root)) return;
      done(id);
    };
    dlg.oncancel = (e) => {
      e.preventDefault();
      done(null);
    };
    dlg.showModal();
    gsap.fromTo(dlg, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.2, ease: 'power2.out' });
  });
}

export async function confirmDialog(message: string, okLabel = t('save'), danger = false) {
  const { action } = await ask({
    title: message,
    actions: [
      { id: 'cancel', label: t('cancel') },
      { id: 'ok', label: okLabel, variant: danger ? 'danger' : 'primary' },
    ],
  });
  return action === 'ok';
}

let toastTimer: ReturnType<typeof setTimeout>;
export function toast(message: string) {
  const el = document.getElementById('toast')!;
  el.textContent = message;
  el.hidden = false;
  gsap.fromTo(el, { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.2 });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => gsap.to(el, { opacity: 0, duration: 0.3, onComplete: () => void (el.hidden = true) }), 2600);
}

export function download(name: string, content: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Small helper for building DOM without innerHTML (safe for user text). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean | undefined> = {}, ...children: (Node | string | null | false)[]) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === undefined) continue;
    if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== false));
  return el;
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}
