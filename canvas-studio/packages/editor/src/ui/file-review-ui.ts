// «Согласования» on the right: one round for the whole mockup or presentation.
// Nobody has been asked yet — a note and «Передать на согласование». The person
// asked accepts or sends it back with a comment. The same tab keeps the history.

import { locale, tr } from '#core';
import { APPROVAL_COLORS } from '../approvals.ts';
import { comments as commentsApi, fileReview as api, CloudError, type FileReviewInfo, type FileReviewResult, type FileReviewStatus } from '../cloud.ts';
import { h } from './dom.ts';

export interface FileReviewHost {
  fileId: () => string;
  userId: () => string | null;
  /** Owner or editor of the file. */
  canEdit: () => boolean;
  /** A file on the server, not one kept only in this browser. */
  cloud: () => boolean;
  slides: () => boolean;
  toast(text: string, kind?: 'error'): void;
  review: () => FileReviewInfo | null;
  apply(review: FileReviewInfo | null): void;
}

const STATUS_LABELS: Record<FileReviewStatus, string> = {
  REVIEW: 'На согласовании',
  APPROVED: 'Принято',
  CHANGES: 'На доработке',
};

const EVENT_LABELS: Record<string, string> = {
  REVIEW: 'Передано на согласование',
  APPROVED: 'Принято',
  CHANGES: 'На доработку',
  WITHDRAWN: 'Отозвано',
};

function message(error: unknown): string {
  return error instanceof CloudError || error instanceof Error ? error.message : String(error);
}

function when(at: number): string {
  return new Date(at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function done(host: FileReviewHost, r: FileReviewResult, text: string): void {
  host.apply(r.review);
  host.toast(r.mailFailed ? tr('Готово, но письмо не ушло. Напишите человеку сами.') : text, r.mailFailed ? 'error' : undefined);
}

/** A small modal form: the body, the main button, what it does (an error is shown in the form). */
function openForm(title: string, body: HTMLElement[], submitLabel: string, submit: (error: HTMLElement) => Promise<boolean>): HTMLElement {
  const error = h('p', { class: 'dialog-error', role: 'alert' });
  const send = h('button', { class: 'text-button primary', type: 'submit' }, submitLabel) as HTMLButtonElement;
  const cancel = h('button', { class: 'text-button', type: 'button' }, tr('Отмена'));
  const form = h(
    'form',
    { class: 'dialog review-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('header', { class: 'dialog-header' }, h('h2', {}, title)),
    h('div', { class: 'dialog-body' }, ...body, error),
    h('footer', { class: 'dialog-footer' }, cancel, send),
  );
  const overlay = h('div', { class: 'dialog-overlay' }, form);
  const close = () => overlay.remove();
  cancel.addEventListener('click', close);
  overlay.addEventListener('pointerdown', (e) => {
    if (e.target === overlay) close();
  });
  form.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    error.textContent = '';
    send.disabled = true;
    void submit(error).then((ok) => {
      if (ok) close();
      else send.disabled = false;
    });
  });
  document.body.append(overlay);
  return form;
}

/** «Передать на согласование»: one person of the file, and a note if needed. */
export async function askFileReview(host: FileReviewHost): Promise<void> {
  let people: { id: string; name: string }[];
  try {
    people = (await commentsApi.people(host.fileId())).filter((p) => p.id !== host.userId());
  } catch (error) {
    return host.toast(message(error), 'error');
  }
  if (!people.length) return host.toast(tr('Кроме вас, у файла никого нет. Пригласите человека через «Поделиться».'));
  const again = host.review();
  const radios = people.map((p) => ({ p, box: h('input', { type: 'radio', name: 'file-review-reviewer', value: p.id }) as HTMLInputElement }));
  const pick = radios.find((r) => r.p.id === again?.reviewer?.id) ?? (radios.length === 1 ? radios[0] : undefined);
  if (pick) pick.box.checked = true;
  const note = h('textarea', { class: 'dialog-input branches-desc', rows: 3, maxLength: 2000, placeholder: tr('Что посмотреть'), 'aria-label': tr('Записка') }) as HTMLTextAreaElement;
  const form = openForm(
    tr('Передать на согласование'),
    [h('div', { class: 'review-people', role: 'radiogroup', 'aria-label': tr('Кому отправить') }, ...radios.map(({ p, box }) => h('label', { class: 'review-person' }, box, h('span', {}, p.name)))), note],
    tr('Передать'),
    async (error) => {
      const reviewer = radios.find((r) => r.box.checked)?.p.id;
      if (!reviewer) {
        error.textContent = tr('Выберите, кому отправить');
        return false;
      }
      try {
        done(host, await api.ask(host.fileId(), { reviewer, note: note.value.trim() }), tr('Передано на согласование'));
        return true;
      } catch (err) {
        error.textContent = message(err);
        return false;
      }
    },
  );
  requestAnimationFrame(() => (pick?.box ?? radios[0]?.box ?? (form.querySelector('textarea') as HTMLElement | null))?.focus());
}

/** «На доработку»: a comment is required. */
function askChanges(host: FileReviewHost): void {
  const note = h('textarea', { class: 'dialog-input branches-desc', rows: 4, maxLength: 2000, placeholder: tr('Что нужно доработать'), 'aria-label': tr('Комментарий') }) as HTMLTextAreaElement;
  openForm(tr('На доработку'), [note], tr('Отправить на доработку'), async (error) => {
    if (!note.value.trim()) {
      error.textContent = tr('Напишите, что доработать');
      return false;
    }
    try {
      done(host, await api.answer(host.fileId(), 'changes', note.value.trim()), tr('Отправлено на доработку'));
      return true;
    } catch (err) {
      error.textContent = message(err);
      return false;
    }
  });
  requestAnimationFrame(() => note.focus());
}

function historyList(review: FileReviewInfo): HTMLElement {
  return h(
    'ol',
    { class: 'approval-history' },
    ...[...review.history].reverse().map((e) => {
      const who = e.status === 'REVIEW' && e.reviewer ? `${e.by} → ${e.reviewer}` : e.by;
      return h('li', {}, h('span', {}, `${tr(EVENT_LABELS[e.status] ?? e.status)} · ${who}`), h('span', { class: 'hint small' }, when(e.at)), e.note ? h('span', { class: 'review-note' }, e.note) : null);
    }),
  );
}

/** The «Согласования» tab: the round, the answer, and the history. */
export function buildFileReview(host: FileReviewHost, body: HTMLElement): void {
  const review = host.review();
  const cloud = host.cloud();
  if (!cloud) {
    body.append(h('p', { class: 'hint' }, tr('Согласование работает для файлов на сервере.')));
    return;
  }
  if (!review?.status) {
    if (!review?.history.length) body.append(h('p', { class: 'hint' }, host.slides() ? tr('Презентацию ещё не передавали на согласование.') : tr('Макет ещё не передавали на согласование.')));
    if (host.canEdit()) {
      const send = h('button', { class: 'text-button primary wide file-review-send', type: 'button' }, tr('Передать на согласование')) as HTMLButtonElement;
      send.addEventListener('click', () => {
        send.disabled = true;
        void askFileReview(host).finally(() => {
          send.disabled = false;
        });
      });
      body.append(send);
    }
    if (review && review.history.length) body.append(h('div', { class: 'subsection-title' }, tr('История')), historyList(review));
    return;
  }

  const status = review.status;
  body.append(h('p', { class: 'approval-status' }, h('i', { class: 'approval-dot', style: `background:${APPROVAL_COLORS[status]}` }), h('span', {}, tr(STATUS_LABELS[status]))));
  const who =
    status === 'APPROVED'
      ? tr('Принял(а) {0}', review.reviewer?.name || '') + `, ${when(review.approvedAt ?? review.at)}`
      : status === 'CHANGES'
        ? tr('На доработку отправил(а) {0}', review.reviewer?.name || '') + `, ${when(review.at)}`
        : tr('Проверяет {0}', review.reviewer?.name || '');
  body.append(h('p', { class: 'hint small' }, who));
  if (review.note) body.append(h('p', { class: 'approval-note' }, review.note));

  const me = host.userId();
  const buttons: HTMLElement[] = [];
  const act = (text: string, run: () => Promise<void> | void, primary = false, extra = '') => {
    const b = h('button', { class: `text-button${primary ? ' primary' : ''}${extra}`, type: 'button' }, text) as HTMLButtonElement;
    b.addEventListener('click', () => {
      b.disabled = true;
      void Promise.resolve(run()).finally(() => {
        b.disabled = false;
      });
    });
    buttons.push(b);
  };
  if (status === 'REVIEW' && me && me === review.reviewer?.id) {
    act(
      tr('Принять'),
      async () => {
        try {
          done(host, await api.answer(host.fileId(), 'approved', ''), tr('Принято'));
        } catch (error) {
          host.toast(message(error), 'error');
        }
      },
      true,
    );
    act(tr('На доработку'), () => askChanges(host));
  }
  if (host.canEdit() && (status === 'CHANGES' || status === 'APPROVED')) act(tr('Передать снова'), () => askFileReview(host), status === 'CHANGES');
  if (buttons.length) body.append(h('div', { class: 'button-row wrap' }, ...buttons));
  if (host.canEdit() && status === 'REVIEW') {
    const off = h('button', { class: 'link-button approval-off', type: 'button' }, tr('Отозвать согласование'));
    off.addEventListener('click', () => {
      off.disabled = true;
      void api
        .withdraw(host.fileId())
        .then((r) => {
          host.apply(r.review);
          host.toast(tr('Согласование отозвано'));
        })
        .catch((error: unknown) => host.toast(message(error), 'error'))
        .finally(() => {
          off.disabled = false;
        });
    });
    body.append(off);
  }
  if (review.history.length) body.append(h('div', { class: 'subsection-title' }, tr('История')), historyList(review));
}
