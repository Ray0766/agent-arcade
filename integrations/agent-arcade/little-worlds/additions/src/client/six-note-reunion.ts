import type { CourtyardRadioAudio } from './ambient-music.ts';
import { sixNotePads, sixNotePitch, sixNoteSpread, type SixNoteKey, type SixNotePart } from './six-note-score.ts';
import type { Notes } from '../shared/pair-score.ts';
import './six-note-reunion.css';

export interface SixNoteReunionView {
  id: string;
  notes: Readonly<Notes>;
  mine: SixNotePart;
  step: number;
  revision: number;
  last?: { note: SixNoteKey; correct: boolean };
}
export type ReunionPress = { id: string; revision: number; note: SixNoteKey };
type Audio = Pick<CourtyardRadioAudio, 'setRadioPhrase' | 'playRadioNote'>;
const tr = (zh: string, en: string) => document.documentElement.lang.startsWith('zh') ? zh : en;
const author = (index: number): SixNotePart => index < 3 ? 'guest' : 'owner';

export function createSixNoteReunion(host: HTMLElement, audio: Audio, submit: (press: ReunionPress) => void) {
  const root = document.createElement('section');
  root.className = 'six-note-score six-note-reunion';
  root.dataset.sixNoteReunion = '';
  root.tabIndex = -1;
  root.hidden = true;
  const title = document.createElement('h3');
  title.className = 'six-note-title';
  const sheet = sixNoteSpread(false);
  const notes = sheet.cells.flat();
  const hint = document.createElement('p');
  hint.className = 'six-note-hint';
  hint.setAttribute('role', 'status');
  const keys = document.createElement('div');
  keys.className = 'radio-phrase-keys six-note-keys';
  const pads = sixNotePads(press);
  keys.append(...pads);
  root.append(title, sheet.spread, hint, keys);
  host.append(root);

  let view: SixNoteReunionView | null = null;
  let language = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pending: SixNoteKey[] = [];
  const events = new AbortController();

  function press(note: SixNoteKey) {
    if (view && !document.hidden && view.step < 6 && author(view.step) === view.mine) {
      submit({ id: view.id, revision: view.revision, note });
    }
  }

  root.addEventListener('keydown', event => {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key !== '1' && event.key !== '2' && event.key !== '3') return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) press(Number(event.key) as SixNoteKey);
  });

  function release() {
    clearTimeout(timer);
    timer = undefined;
    pending.length = 0;
    for (const pad of pads) pad.removeAttribute('data-cue');
    audio.setRadioPhrase(false);
  }

  function soundNext() {
    const key = pending.shift();
    for (const pad of pads) pad.toggleAttribute('data-cue', pad.textContent === String(key));
    if (!key) { timer = undefined; return; }
    audio.playRadioNote(sixNotePitch(key));
    timer = setTimeout(soundNext, 180);
  }

  function visibility() {
    if (!view) return;
    if (document.hidden) release();
    else audio.setRadioPhrase(true);
  }
  document.addEventListener('visibilitychange', visibility, { signal: events.signal });
  window.addEventListener('pagehide', () => { if (view) release(); }, { signal: events.signal });

  function frame(next: SixNoteReunionView | null) {
    const previous = view;
    if (!next) {
      if (!previous) return;
      release();
      view = null;
      root.hidden = true;
      delete root.dataset.step;
      hint.textContent = '';
      for (const cell of notes) {
        cell.textContent = '';
        delete cell.dataset.key;
        cell.removeAttribute('aria-current');
        cell.removeAttribute('data-played');
        cell.removeAttribute('data-selected');
      }
      return;
    }
    const same = previous?.id === next.id;
    if (same && (next.revision < previous.revision ||
        (next.revision === previous.revision && language === document.documentElement.lang))) return;
    if (!same) {
      if (previous) release();
      if (!document.hidden) audio.setRadioPhrase(true);
    }
    // A slow presence pulse can include multiple accepted keys. Sound only
    // steps actually taken since our last frame, never the rest of the score.
    if (same && next.revision > previous.revision && !document.hidden) {
      pending.push(...next.notes.slice(previous.step, next.step));
      if (next.last && !next.last.correct) pending.push(next.last.note);
      if (timer === undefined && pending.length) soundNext();
    }
    view = next;
    language = document.documentElement.lang;
    root.hidden = false;
    root.dataset.step = String(next.step);
    const done = next.step === 6;
    const turn = !done && author(next.step) === next.mine;
    title.textContent = tr('重奏我们的小曲', 'Play our tune again');
    root.setAttribute('aria-label', title.textContent);
    sheet.labels.forEach((label, i) => {
      const mine = author(i * 3) === next.mine;
      sheet.sheets[i].toggleAttribute('data-mine', mine);
      label.textContent = (i === 0 ? tr('前三音', 'Opening') : tr('后三音', 'Reply')) +
        (mine ? tr(' · 我', ' · Me') : tr(' · 对方', ' · Partner'));
    });
    notes.forEach((cell, i) => {
      cell.textContent = String(next.notes[i]);
      cell.dataset.key = String(next.notes[i]);
      cell.toggleAttribute('data-played', i < next.step);
      cell.toggleAttribute('data-selected', i === next.step);
      if (i === next.step) cell.setAttribute('aria-current', 'step');
      else cell.removeAttribute('aria-current');
    });
    for (const pad of pads) {
      pad.setAttribute('aria-disabled', String(!turn));
      pad.tabIndex = turn ? 0 : -1;
    }
    const wrong = next.last?.correct === false;
    const key = next.notes[next.step];
    hint.textContent = done ? tr('六音已合奏完毕。', 'You played all six notes.') : [
      wrong && turn ? tr('音不对，再试这格。', 'Try this note again. ') : '',
      turn ? tr(`轮到你 · 第 ${next.step + 1} 音，按 ${key}`, `Your turn · note ${next.step + 1}: press ${key}`) :
        tr(`等对方弹第 ${next.step + 1} 音`, `Waiting for your partner on note ${next.step + 1}`),
    ].join('');
    if (!same && !document.hidden) root.focus({ preventScroll: true });
  }
  return {
    frame,
    dispose() {
      frame(null);
      events.abort();
      root.remove();
    },
  };
}
