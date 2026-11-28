import type { CourtyardRadioAudio } from './ambient-music.ts';
import './radio-phrase.css';
import './six-note-score.css';

export type SixNoteKey = 1 | 2 | 3;
export type SixNotePart = 'guest' | 'owner';
type Slot = 0 | 1 | 2;
type Phrase = readonly [SixNoteKey | null, SixNoteKey | null, SixNoteKey | null];
type Names = Readonly<Record<SixNotePart, string>>;
export type SixNoteParts = Readonly<Record<SixNotePart, Phrase>>;
export type SixNoteEdit = { part: SixNotePart; index: Slot; note: SixNoteKey };
export type SixNoteDraft = {
  parts: SixNoteParts; mine: SixNotePart; editable: boolean; finalized: boolean; names?: Names;
};
export type HomeSixNoteScore = {
  version: 1; notes: readonly [SixNoteKey, SixNoteKey, SixNoteKey, SixNoteKey, SixNoteKey, SixNoteKey];
  mine: SixNotePart; names?: Names;
};
type Output = Pick<CourtyardRadioAudio, 'setRadioPhrase' | 'playRadioNote'>;
type ScoreGlyph = HTMLButtonElement | HTMLSpanElement;
const parts = ['guest', 'owner'] as const;
const slots = [0, 1, 2] as const;
const keys = [1, 2, 3] as const;
// The opening of Evening Bells supplies the three pitches. Keep the version 1
// mapping fixed so later changes to the radio arrangement do not change saved scores.
const pitches = [74, 76, 79] as const;
export function sixNotePitch(key: SixNoteKey) { return pitches[key - 1]; }
export const SIX_NOTE_BEAT_MS = 620;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string) {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

function button(className: string) {
  const node = element('button', className);
  node.type = 'button';
  return node;
}

function text(zh: string, en: string) {
  return document.documentElement.lang.startsWith('zh') ? zh : en;
}

export function sixNoteSpread(editable: boolean) {
  const spread = element('div', 'six-note-spread');
  const labels = parts.map(() => element('h4', 'six-note-part-title'));
  const cells = parts.map(() => slots.map(() => editable ? button('six-note-cell') : element('span', 'six-note-cell')));
  const sheets = parts.map((part, index) => {
    const sheet = element('section', 'six-note-part');
    sheet.dataset.part = part;
    const row = element('div', 'six-note-row');
    row.append(...cells[index]);
    sheet.append(labels[index], row);
    return sheet;
  });
  spread.append(...sheets);
  return { spread, labels, cells, sheets };
}

export function sixNotePads(input?: (key: SixNoteKey) => void) {
  return keys.map(key => {
    const pad = input ? button('six-note-key') : element('span', 'six-note-key');
    pad.textContent = String(key);
    if (pad instanceof HTMLButtonElement && input) pad.onclick = () => input(key);
    return pad;
  });
}

class SixNoteSurface {
  readonly root = element('section', 'six-note-score');
  private readonly title = element('h3', 'six-note-title');
  private readonly labels: HTMLElement[];
  private readonly cells: ScoreGlyph[][];
  private readonly sheets: HTMLElement[];
  private readonly pads: ScoreGlyph[];
  private readonly replay = button('six-note-replay');
  private readonly hint = element('p', 'six-note-hint');
  private readonly context = new AbortController();
  private view: SixNoteDraft | null = null;
  private position: Slot = 0;
  private requested?: SixNoteEdit;
  private timer?: ReturnType<typeof setTimeout>;
  private sounding: number | null = null;
  private playing = false;
  private language = document.documentElement.lang;

  constructor(host: HTMLElement, private readonly audio: Output, private readonly onNote?: (edit: SixNoteEdit) => void) {
    this.root.hidden = true;
    this.root.classList.toggle('six-note-paper', !onNote);
    const { spread, labels, cells, sheets } = sixNoteSpread(!!onNote);
    this.labels = labels;
    this.cells = cells;
    this.sheets = sheets;
    this.pads = sixNotePads(onNote ? key => this.edit(key) : undefined);
    const keysRow = element('div', 'radio-phrase-keys six-note-keys');
    keysRow.append(...this.pads);
    this.root.append(this.title, spread, this.hint, keysRow, this.replay);
    host.append(this.root);
    this.cells.forEach((row, partIndex) => row.forEach((cell, index) => {
      if (!(cell instanceof HTMLButtonElement)) return;
      cell.onclick = () => {
        if (!this.canEdit() || this.view?.mine !== parts[partIndex]) return;
        this.position = slots[index];
        this.paint();
      };
    }));
    this.replay.onclick = () => this.playing ? this.stop() : this.listen();
    this.root.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing || !this.canEdit()) return;
      const key = keys.find(key => String(key) === event.key);
      if (!key) return;
      event.preventDefault();
      if (!event.repeat) this.edit(key);
    }, { signal: this.context.signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.stop(); }, { signal: this.context.signal });
    window.addEventListener('pagehide', () => this.stop(), { signal: this.context.signal });
  }

  frame(view: SixNoteDraft | null) {
    const old = this.view, language = document.documentElement.lang;
    if (!view && !old) return;
    const changed = !!view && parts.some(part => slots.some(index => view.parts[part][index] !== old?.parts[part][index]));
    if (!changed && view && old && this.language === language && old.mine === view.mine && old.editable === view.editable &&
      old.finalized === view.finalized && parts.every(part => old.names?.[part] === view.names?.[part])) return;
    if (!view || !old || view.mine !== old.mine) {
      this.position = view ? this.nextSlot(view.parts[view.mine], 0) : 0;
      this.requested = undefined;
    }
    if (view && this.requested && view.parts[this.requested.part][this.requested.index] === this.requested.note) {
      if (this.position === this.requested.index) this.position = this.nextSlot(view.parts[this.requested.part], this.position);
      this.requested = undefined;
    }
    this.view = view;
    this.language = language;
    if (!view || changed) this.stop();
    this.paint();
  }

  dispose() {
    this.frame(null);
    this.context.abort();
    this.root.remove();
  }

  private nextSlot(phrase: Phrase, current: Slot) {
    return slots.find(index => phrase[index] === null) ?? current;
  }

  private canEdit() {
    return !!this.onNote && !!this.view?.editable && !this.view.finalized && !this.playing;
  }

  private edit(note: SixNoteKey) {
    const view = this.view;
    if (!view || !this.canEdit() || view.parts[view.mine][this.position] === note) return;
    this.requested = { part: view.mine, index: this.position, note };
    this.onNote?.(this.requested);
  }

  private listenable() {
    const view = this.view;
    if (!view) return [];
    const guest = view.parts.guest;
    if (guest.some(note => note === null)) return [];
    const owner = view.parts.owner;
    const notes = owner.includes(null) ? guest : [...guest, ...owner];
    return notes.filter((note): note is SixNoteKey => note !== null);
  }

  private listen() {
    const notes = this.listenable();
    if (!notes.length) return;
    this.playing = true;
    this.audio.setRadioPhrase(true);
    this.paint();
    const start = performance.now() + 160;
    const step = (index: number) => {
      const key = notes[index];
      if (key == null) { this.stop(); return; }
      this.sounding = index;
      this.paint();
      this.audio.playRadioNote(sixNotePitch(key));
      this.timer = setTimeout(() => step(index + 1), Math.max(0, start + (index + 1) * SIX_NOTE_BEAT_MS - performance.now()));
    };
    this.timer = setTimeout(() => step(0), Math.max(0, start - performance.now()));
  }

  private stop() {
    if (!this.playing) return;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.playing = false;
    this.sounding = null;
    this.audio.setRadioPhrase(false);
    this.paint();
  }

  private paint() {
    const view = this.view;
    this.root.hidden = !view;
    if (!view) return;
    const editable = this.canEdit();
    const style = this.onNote ? text('合写一段', 'Write a phrase together') : text('合写的小曲', 'Our little tune');
    this.title.textContent = style;
    this.root.setAttribute('aria-label', style);
    const sounding = this.sounding === null ? null : this.listenable()[this.sounding];
    parts.forEach((part, index) => {
      const player = view.names?.[part]?.trim() || (part === 'guest' ? text('访客', 'Visitor') : text('房主', 'Host'));
      const caption = part === 'guest' ? text('前三音', 'Opening') : text('后三音', 'Reply');
      const mine = view.mine === part;
      this.labels[index].textContent = `${caption} · ${mine ? text('我', 'Me') : player}`;
      this.sheets[index].toggleAttribute('data-mine', mine);
      slots.forEach(slot => {
        const cell = this.cells[index][slot], key = view.parts[part][slot];
        const active = this.sounding === index * 3 + slot;
        cell.textContent = key === null ? '·' : String(key);
        cell.dataset.key = key === null ? 'empty' : String(key);
        if (cell instanceof HTMLButtonElement) cell.disabled = !editable || !mine;
        cell.toggleAttribute('data-cue', active);
        const selected = editable && mine && this.position === slot;
        cell.toggleAttribute('data-selected', selected);
        if (editable && mine) cell.setAttribute('aria-pressed', String(selected)); else cell.removeAttribute('aria-pressed');
        cell.setAttribute('aria-label', `${this.labels[index].textContent} ${slot + 1} / ${key ?? text('空', 'empty')}`);
        if (active) cell.setAttribute('aria-current', 'step'); else cell.removeAttribute('aria-current');
      });
    });
    this.pads.forEach((pad, i) => {
      if (pad instanceof HTMLButtonElement) pad.disabled = !editable;
      pad.toggleAttribute('data-cue', sounding === keys[i]);
    });
    this.hint.textContent = editable ? text('点 1、2、3 写音，点已填的音可以改。', 'Choose 1, 2 or 3. Select a filled slot to change it.') : '';
    this.hint.hidden = !editable;
    const total = this.listenable().length;
    this.replay.disabled = total === 0;
    this.replay.textContent = this.playing ? text('停止试听', 'Stop') : total === 3 ? text('试听前三音', 'Play the opening') :
      this.onNote ? text('试听六音', 'Play all six notes') : text('重播小曲', 'Replay the tune');
  }
}

export function createCourtyardSixNoteControls(host: HTMLElement, audio: Output, onNote: (edit: SixNoteEdit) => void) {
  return new SixNoteSurface(host, audio, onNote);
}

export function createHomeSixNoteScore(host: HTMLElement, audio: Output) {
  const surface = new SixNoteSurface(host, audio);
  return {
    frame(score: HomeSixNoteScore | null) {
      if (score?.version !== 1) { surface.frame(null); return; }
      const [a, b, c, d, e, f] = score.notes;
      surface.frame({ parts: { guest: [a, b, c], owner: [d, e, f] }, mine: score.mine, names: score.names,
        editable: false, finalized: true });
    },
    dispose: () => surface.dispose(),
  };
}
