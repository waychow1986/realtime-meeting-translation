import type { GlossaryTerm, TermInput, TermProblem } from '../shared/glossary.js';
import { GLOSSARY_MAX_TERMS } from '../shared/glossary.js';
import { createTerm, deleteTerm, fetchGlossary, updateTerm, type GlossaryResult } from './glossaryClient.js';
import {
  countText,
  deletedMessage,
  fieldErrors,
  filterTerms,
  isDirty,
  isOverLength,
  lengthText,
  savedMessage,
  sortTerms,
  type FieldErrors,
} from './glossaryModel.js';
import { GLOSSARY_MESSAGES as M } from './messages.js';

/**
 * Team glossary side panel (FR-001–FR-015, LF-001–LF-010, TD-1012, TD-1013, TD-1018).
 * Opening and editing never touch the run state; contents are rendered with textContent / value only.
 */
export interface GlossaryPanelElements {
  button: HTMLButtonElement;
  panel: HTMLElement;
  topbar: HTMLElement;
  refresh: HTMLButtonElement;
  close: HTMLButtonElement;
  tools: HTMLElement;
  search: HTMLInputElement;
  add: HTMLButtonElement;
  count: HTMLElement;
  banner: HTMLElement;
  body: HTMLElement;
  deleteDialog: HTMLDialogElement;
  deleteText: HTMLElement;
  deleteCancel: HTMLButtonElement;
  deleteConfirm: HTMLButtonElement;
  discardDialog: HTMLDialogElement;
  discardKeep: HTMLButtonElement;
  discardConfirm: HTMLButtonElement;
  toast: HTMLElement;
}

interface Editing {
  /** null = a new term. */
  id: string | null;
  source: string;
  target: string;
  original: TermInput | null;
  errors: FieldErrors;
  saveError: string | null;
  busy: boolean;
}

type View = 'loading' | 'list' | 'load-error';

const TOAST_MS = 5_000;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function plusButton(label: string, className: string): HTMLButtonElement {
  const button = el('button', className);
  button.type = 'button';
  const plus = el('span', 'glossary-plus', '＋');
  plus.setAttribute('aria-hidden', 'true');
  button.append(plus, label);
  return button;
}

function problemsToErrors(problems: readonly TermProblem[]): FieldErrors {
  const errors: FieldErrors = {};
  for (const p of problems) {
    if (p.field === 'source') errors.source = p.reason === 'empty' ? M.sourceEmpty : M.sourceTooLong(p.length ?? 0);
    else errors.target = p.reason === 'empty' ? M.targetEmpty : M.targetTooLong(p.length ?? 0);
  }
  return errors;
}

export class GlossaryPanel {
  private terms: GlossaryTerm[] = [];
  private view: View = 'loading';
  private search = '';
  private editing: Editing | null = null;
  private highlightId: string | null = null;
  private pendingDelete: GlossaryTerm | null = null;
  private loadSeq = 0;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly ui: GlossaryPanelElements,
    private readonly isListening: () => boolean,
  ) {
    ui.button.addEventListener('click', () => (this.isOpen() ? this.requestClose() : this.open()));
    ui.close.addEventListener('click', () => this.requestClose());
    ui.refresh.addEventListener('click', () => void this.reload('refresh'));
    ui.add.addEventListener('click', () => this.startEdit(null));
    ui.search.addEventListener('input', () => {
      this.search = ui.search.value;
      this.render();
    });
    ui.panel.addEventListener('keydown', (event) => this.onKeydown(event));
    ui.deleteCancel.addEventListener('click', () => ui.deleteDialog.close());
    ui.deleteDialog.addEventListener('close', () => {
      if (ui.deleteDialog.returnValue !== 'confirm') this.pendingDelete = null;
      ui.deleteDialog.returnValue = '';
    });
    ui.deleteConfirm.addEventListener('click', () => {
      ui.deleteDialog.close('confirm');
      void this.confirmDelete();
    });
    ui.discardKeep.addEventListener('click', () => {
      ui.discardDialog.close();
      this.focusField('source');
    });
    ui.discardConfirm.addEventListener('click', () => {
      ui.discardDialog.close();
      this.editing = null;
      this.hide();
    });
    const place = () => this.place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, { passive: true });
  }

  isOpen(): boolean {
    return !this.ui.panel.hidden;
  }

  /** Opens the panel and reads the latest glossary every time (TD-1012). */
  open(): void {
    this.editing = null;
    this.setBanner(null);
    this.search = '';
    this.ui.search.value = '';
    this.highlightId = null;
    this.ui.panel.hidden = false;
    this.ui.button.setAttribute('aria-expanded', 'true');
    this.place();
    this.view = 'loading';
    this.render();
    this.ui.close.focus();
    void this.reload('open');
  }

  /** Closing with unsaved input asks first (FR-014). */
  requestClose(): void {
    if (this.editing && isDirty(this.editing, this.editing.original)) {
      if (!this.ui.discardDialog.open) this.ui.discardDialog.showModal();
      return;
    }
    this.editing = null;
    this.hide();
  }

  private hide(): void {
    this.ui.panel.hidden = true;
    this.ui.button.setAttribute('aria-expanded', 'false');
    this.ui.button.focus();
  }

  /** Below the control bar down to the bottom of the viewport (TD-1013). */
  private place(): void {
    if (!this.isOpen()) return;
    const top = Math.max(0, Math.round(this.ui.topbar.getBoundingClientRect().bottom));
    this.ui.panel.style.top = `${top}px`;
  }

  private onKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;
    if (event.key === 'Escape') {
      // A filled search box clears itself on Esc first (browser default).
      if (target === this.ui.search && this.ui.search.value) return;
      event.preventDefault();
      this.requestClose();
      return;
    }
    if (event.key === 'Enter' && this.editing && target instanceof HTMLInputElement && target.dataset.field) {
      event.preventDefault();
      void this.save();
    }
  }

  private async reload(reason: 'open' | 'refresh' | 'retry'): Promise<void> {
    const seq = ++this.loadSeq;
    const result = await fetchGlossary();
    if (seq !== this.loadSeq || !this.isOpen()) return;
    if (result.kind === 'ok') {
      this.terms = result.terms;
      this.view = 'list';
      if (reason !== 'open') this.setBanner(null);
      this.render();
      if (reason === 'refresh') this.showToast([M.refreshed]);
      if (reason === 'open') this.focusDefault();
      return;
    }
    if (reason === 'open' || (this.view !== 'list' && !this.editing)) {
      const wasError = this.view === 'load-error';
      this.view = 'load-error';
      this.render();
      if (wasError) this.showToast([M.refreshFailed]);
      return;
    }
    // The list stays as it was (possibly while editing); only say that reading failed.
    this.showToast([M.refreshFailed]);
  }

  private focusDefault(): void {
    if (this.terms.length === 0) this.ui.body.querySelector<HTMLButtonElement>('button')?.focus();
    else this.ui.search.focus();
  }

  private startEdit(term: GlossaryTerm | null): void {
    if (this.editing) return;
    this.setBanner(null);
    this.highlightId = null;
    this.editing = {
      id: term?.id ?? null,
      source: term?.source ?? '',
      target: term?.target ?? '',
      original: term ? { source: term.source, target: term.target } : null,
      errors: {},
      saveError: null,
      busy: false,
    };
    this.render();
    this.focusField('source');
  }

  private cancelEdit(): void {
    const id = this.editing?.id ?? null;
    this.editing = null;
    this.render();
    this.focusAfterEdit(id);
  }

  private focusField(field: 'source' | 'target'): void {
    this.ui.body.querySelector<HTMLInputElement>(`input[data-field="${field}"]`)?.focus();
  }

  private focusAfterEdit(id: string | null): void {
    const row = id ? this.ui.body.querySelector<HTMLElement>(`tr[data-id="${CSS.escape(id)}"]`) : null;
    (row?.querySelector<HTMLButtonElement>('button') ?? (this.ui.add.disabled ? this.ui.search : this.ui.add)).focus();
  }

  private async save(): Promise<void> {
    const editing = this.editing;
    if (!editing || editing.busy) return;
    const input = { source: editing.source, target: editing.target };
    editing.errors = fieldErrors(input, this.terms, editing.id);
    editing.saveError = null;
    if (editing.errors.source || editing.errors.target) {
      this.render();
      this.focusField(editing.errors.source ? 'source' : 'target');
      return;
    }
    editing.busy = true;
    this.render();
    const result = editing.id === null ? await createTerm(input) : await updateTerm(editing.id, input);
    if (this.editing !== editing) return;
    editing.busy = false;
    this.applySaveResult(editing, result);
  }

  private applySaveResult(editing: Editing, result: GlossaryResult): void {
    switch (result.kind) {
      case 'ok': {
        this.terms = result.terms;
        this.editing = null;
        this.highlightId = result.term?.id ?? null;
        this.render();
        this.focusAfterEdit(this.highlightId);
        if (result.term) this.showToast(savedMessage(result.term.source, result.term.target, this.isListening()));
        return;
      }
      case 'invalid':
        editing.errors = problemsToErrors(result.problems);
        break;
      case 'duplicate': {
        this.terms = result.terms;
        const conflict = result.terms.find((t) => t.id === result.conflictId);
        editing.errors = { source: conflict ? M.duplicate(conflict.source, conflict.target) : M.duplicate(editing.source.trim(), '') };
        break;
      }
      case 'full':
        this.terms = result.terms;
        editing.saveError = M.fullOnSave;
        break;
      case 'not-found':
        // Deleted by someone else while being edited: not saved, list refreshed (FR-013, AC17).
        this.terms = result.terms;
        this.editing = null;
        this.render();
        this.setBanner({ kind: 'info', text: M.goneOnSave });
        this.focusAfterEdit(null);
        return;
      case 'unavailable':
        editing.saveError = M.saveFailed;
        break;
    }
    this.render();
    this.focusField(editing.errors.source ? 'source' : 'target');
  }

  private askDelete(term: GlossaryTerm): void {
    this.pendingDelete = term;
    this.ui.deleteText.textContent = `“${term.source} → ${term.target}”`;
    this.ui.deleteDialog.returnValue = '';
    this.ui.deleteDialog.showModal();
  }

  private async confirmDelete(): Promise<void> {
    const term = this.pendingDelete;
    this.pendingDelete = null;
    if (!term) return;
    this.setBanner(null);
    const result = await deleteTerm(term.id);
    if (result.kind === 'ok') {
      this.terms = result.terms;
      this.render();
      this.focusAfterEdit(null);
      this.showToast(deletedMessage(term.source, this.isListening()));
    } else if (result.kind === 'not-found') {
      this.terms = result.terms;
      this.render();
      this.setBanner({ kind: 'info', text: M.goneOnDelete(term.source) });
    } else {
      this.setBanner({ kind: 'error', text: M.deleteFailed(term.source) });
    }
  }

  private setBanner(banner: { kind: 'error' | 'info'; text: string } | null): void {
    this.ui.banner.hidden = banner === null;
    this.ui.banner.textContent = banner?.text ?? '';
    this.ui.banner.dataset.kind = banner?.kind ?? '';
  }

  private showToast(lines: readonly string[]): void {
    const toast = this.ui.toast;
    toast.replaceChildren(...lines.map((line, i) => el('span', i === 0 ? 'glossary-toast-main' : 'glossary-toast-extra', line)));
    toast.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, TOAST_MS);
  }

  // ---------- rendering ----------

  private render(): void {
    const { ui } = this;
    const listView = this.view === 'list';
    ui.tools.hidden = !listView;
    ui.refresh.disabled = this.view === 'loading';
    if (!listView) {
      ui.body.replaceChildren(this.view === 'loading' ? this.renderLoading() : this.renderLoadError());
      return;
    }
    const total = this.terms.length;
    const editing = this.editing;
    ui.search.hidden = total === 0;
    ui.add.disabled = total >= GLOSSARY_MAX_TERMS || editing !== null;
    const searching = this.search.trim() !== '';
    const rows = sortTerms(filterTerms(this.terms, this.search));
    ui.count.textContent = countText({ total, shown: rows.length, searching });
    ui.count.classList.toggle('is-full', total >= GLOSSARY_MAX_TERMS);

    if (total === 0 && !editing) {
      ui.body.replaceChildren(this.renderEmpty());
      return;
    }
    const table = el('table', 'glossary-table');
    table.setAttribute('aria-label', M.listLabel);
    const head = el('thead');
    const headRow = el('tr');
    const thSource = el('th', 'col-source', M.colSource);
    thSource.scope = 'col';
    thSource.setAttribute('aria-sort', 'ascending');
    const thTarget = el('th', 'col-target', M.colTarget);
    thTarget.scope = 'col';
    const thOps = el('th', 'col-ops');
    thOps.scope = 'col';
    thOps.append(el('span', 'sr-only', M.colActions));
    headRow.append(thSource, thTarget, thOps);
    head.append(headRow);
    const tbody = el('tbody');
    if (editing && editing.id === null) tbody.append(...this.renderEditRows(editing));
    for (const term of rows) {
      if (editing && editing.id === term.id) tbody.append(...this.renderEditRows(editing));
      else tbody.append(this.renderRow(term, editing !== null));
    }
    table.append(head, tbody);
    const children: HTMLElement[] = [table];
    if (searching && rows.length === 0) children.push(el('p', 'glossary-no-result', M.noResult(this.search.trim())));
    ui.body.replaceChildren(...children);
  }

  private renderLoading(): HTMLElement {
    const box = el('p', 'glossary-loading', M.loading);
    box.setAttribute('role', 'status');
    return box;
  }

  private renderLoadError(): HTMLElement {
    const box = el('div', 'glossary-state');
    const retry = el('button', 'primary', M.retry);
    retry.type = 'button';
    retry.addEventListener('click', () => void this.reload('retry'));
    box.append(el('h3', undefined, M.loadErrorTitle), el('p', undefined, M.loadErrorText), retry);
    return box;
  }

  private renderEmpty(): HTMLElement {
    const box = el('div', 'glossary-state');
    const text = el('p');
    text.append(M.emptyText[0], el('br'), M.emptyText[1]);
    const add = plusButton(M.addFirst, 'primary');
    add.addEventListener('click', () => this.startEdit(null));
    box.append(el('h3', undefined, M.emptyTitle), text, add);
    return box;
  }

  private renderRow(term: GlossaryTerm, locked: boolean): HTMLTableRowElement {
    const row = el('tr');
    row.dataset.id = term.id;
    if (term.id === this.highlightId) row.classList.add('just-saved');
    const ops = el('td', 'ops');
    const edit = el('button', 'link', M.edit);
    edit.type = 'button';
    edit.disabled = locked;
    edit.addEventListener('click', () => this.startEdit(term));
    const del = el('button', 'link danger', M.delete);
    del.type = 'button';
    del.disabled = locked;
    del.addEventListener('click', () => this.askDelete(term));
    ops.append(edit, del);
    row.append(el('td', 'src', term.source), el('td', 'dst', term.target), ops);
    return row;
  }

  private renderField(editing: Editing, field: 'source' | 'target'): HTMLElement {
    const wrap = el('div', 'glossary-field');
    const input = el('input');
    input.type = 'text';
    input.dataset.field = field;
    input.value = editing[field];
    input.autocomplete = 'off';
    input.spellcheck = false;
    const label = field === 'source' ? M.sourceLabel : M.targetLabel;
    input.setAttribute('aria-label', label);
    input.placeholder = label;
    input.disabled = editing.busy;
    const error = editing.errors[field];
    const errorId = `glossary-${field}-error`;
    const meta = el('div', 'meta');
    const err = el('span', 'err', error ?? '');
    err.id = errorId;
    const len = el('span', 'len', lengthText(editing[field]));
    len.classList.toggle('over', isOverLength(editing[field]));
    if (error) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', errorId);
    }
    input.addEventListener('input', () => {
      editing[field] = input.value;
      len.textContent = lengthText(input.value);
      len.classList.toggle('over', isOverLength(input.value));
    });
    meta.append(err, len);
    wrap.append(input, meta);
    return wrap;
  }

  private renderEditRows(editing: Editing): HTMLTableRowElement[] {
    const row = el('tr', editing.id === null ? 'adding' : 'editing');
    if (editing.id) row.dataset.id = editing.id;
    const src = el('td', 'src');
    src.append(this.renderField(editing, 'source'));
    const rest = el('td');
    rest.colSpan = 2;
    const actions = el('div', 'edit-actions');
    const cancel = el('button', 'small', M.cancel);
    cancel.type = 'button';
    cancel.disabled = editing.busy;
    cancel.addEventListener('click', () => this.cancelEdit());
    const save = el('button', 'small primary', M.save);
    save.type = 'button';
    save.disabled = editing.busy;
    save.addEventListener('click', () => void this.save());
    actions.append(cancel, save);
    rest.append(this.renderField(editing, 'target'), actions);
    if (editing.saveError) {
      const failure = el('p', 'glossary-save-error', editing.saveError);
      failure.setAttribute('role', 'alert');
      rest.append(failure);
    }
    row.append(src, rest);
    const help = el('tr', `glossary-help ${editing.id === null ? 'adding' : 'editing'}`);
    const helpCell = el('td');
    helpCell.colSpan = 3;
    helpCell.textContent = M.help.join('');
    help.append(helpCell);
    return [row, help];
  }
}

export function initGlossaryPanel(isListening: () => boolean): GlossaryPanel {
  const byId = <T extends HTMLElement>(id: string, type: { new (): T }): T => {
    const node = document.getElementById(id);
    if (!(node instanceof type)) throw new Error(`missing #${id}`);
    return node;
  };
  const topbar = document.querySelector<HTMLElement>('.topbar');
  if (!topbar) throw new Error('missing .topbar');
  return new GlossaryPanel(
    {
      button: byId('glossary-button', HTMLButtonElement),
      panel: byId('glossary-panel', HTMLElement),
      topbar,
      refresh: byId('glossary-refresh', HTMLButtonElement),
      close: byId('glossary-close', HTMLButtonElement),
      tools: byId('glossary-tools', HTMLElement),
      search: byId('glossary-search', HTMLInputElement),
      add: byId('glossary-add', HTMLButtonElement),
      count: byId('glossary-count', HTMLElement),
      banner: byId('glossary-banner', HTMLElement),
      body: byId('glossary-body', HTMLElement),
      deleteDialog: byId('glossary-delete', HTMLDialogElement),
      deleteText: byId('glossary-delete-text', HTMLElement),
      deleteCancel: byId('glossary-delete-cancel', HTMLButtonElement),
      deleteConfirm: byId('glossary-delete-confirm', HTMLButtonElement),
      discardDialog: byId('glossary-discard', HTMLDialogElement),
      discardKeep: byId('glossary-discard-keep', HTMLButtonElement),
      discardConfirm: byId('glossary-discard-confirm', HTMLButtonElement),
      toast: byId('glossary-toast', HTMLElement),
    },
    isListening,
  );
}
