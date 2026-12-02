import { setText } from './i18n.ts';
import { courtyardRadioPhrase, type CourtyardRadioAudio, type CourtyardRadioTrack } from './ambient-music.ts';
import './radio-phrase.css';

type Phase = 'listen' | 'answer' | 'wrong' | 'done';

export class RadioPhrase {
  readonly startButton = document.createElement('button');
  private readonly root = document.createElement('section');
  private readonly status = document.createElement('p');
  private readonly keys = document.createElement('div');
  private readonly pads = [1, 2, 3].map(key => {
    const pad = document.createElement('button');
    pad.type = 'button';
    pad.textContent = String(key);
    pad.onclick = () => this.press(key - 1);
    return pad;
  });
  private readonly replay = document.createElement('button');
  private readonly exit = document.createElement('button');
  private timer: ReturnType<typeof setTimeout> | undefined;
  private phase: Phase = 'listen';
  private melody: number[] = [];
  private pitches: number[] = [];
  private progress = 0;

  constructor(panel: HTMLElement, private readonly audio: CourtyardRadioAudio,
    private readonly canPlay: () => boolean, private readonly light: (on: boolean) => void,
    private readonly leave: () => void) {
    this.startButton.type = this.replay.type = this.exit.type = 'button';
    this.startButton.id = 'visitor-radio-phrase';
    this.startButton.className = 'primary';
    this.startButton.hidden = this.root.hidden = true;
    this.root.className = 'radio-phrase';
    this.root.id = 'radio-phrase';
    this.status.id = 'radio-phrase-status';
    this.status.setAttribute('role', 'status');
    this.root.setAttribute('aria-labelledby', this.status.id);
    this.keys.className = 'radio-phrase-keys';
    this.keys.append(...this.pads);
    setText(this.startButton, 'Echo a radio phrase');
    setText(this.replay, 'Play the phrase again');
    setText(this.exit, 'Leave the phrase');
    this.replay.onclick = () => { if (this.canPlay()) this.demonstrate(); };
    this.exit.onclick = () => this.leave();
    this.root.append(this.status, this.keys, this.replay, this.exit);
    panel.append(this.startButton, this.root);
    window.addEventListener('keydown', event => {
      if (!this.active || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== 'Escape' && !/^[1-3]$/.test(event.key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (event.key === 'Escape') this.leave();
      else this.press(Number(event.key) - 1);
    }, true);
  }

  get active() { return !this.root.hidden; }

  begin(track: CourtyardRadioTrack) {
    this.melody = courtyardRadioPhrase(track);
    this.pitches = [...this.melody].sort((a, b) => a - b);
    this.root.hidden = false;
    this.audio.setRadioPhrase(true);
    this.demonstrate();
    this.exit.focus();
  }

  stop() {
    if (!this.active) return;
    this.clearTimer();
    this.root.hidden = true;
    this.cue(-1);
    this.audio.setRadioPhrase(false);
    this.melody = [];
    this.pitches = [];
    this.progress = 0;
  }

  private clearTimer() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private cue(index: number) {
    this.pads.forEach((pad, i) => pad.toggleAttribute('data-cue', i === index));
    this.light(index !== -1);
  }

  private demonstrate() {
    this.clearTimer();
    if (document.activeElement === this.replay) this.exit.focus();
    this.progress = 0;
    this.cue(-1);
    this.show('listen');
    const step = (index: number) => {
      if (!this.canPlay()) { this.leave(); return; }
      const pitch = this.melody[index];
      if (pitch === undefined) { this.show('answer'); return; }
      this.cue(this.pitches.indexOf(pitch));
      this.audio.playRadioNote(pitch);
      this.timer = setTimeout(() => {
        this.cue(-1);
        this.timer = setTimeout(() => step(index + 1), 185);
      }, 480);
    };
    this.timer = setTimeout(() => step(0), 200);
  }

  private press(index: number) {
    if (this.phase !== 'answer' || !this.canPlay()) return;
    const pitch = this.pitches[index];
    this.clearTimer();
    this.cue(index);
    this.audio.playRadioNote(pitch);
    this.timer = setTimeout(() => this.cue(-1), 250);
    if (pitch !== this.melody[this.progress]) this.show('wrong');
    else if (++this.progress === this.melody.length) this.show('done');
    else this.show('answer');
  }

  private show(phase: Phase) {
    this.phase = phase;
    this.root.dataset.phase = phase;
    const message = {
      listen: 'Watch the lit keys or listen to the phrase.',
      answer: 'Your turn. Press 1, 2 or 3 in the same order.',
      wrong: 'That note was different. Try the phrase again.',
      done: 'You echoed the whole phrase!',
    }[phase];
    setText(this.status, message);
    for (const pad of this.pads) pad.disabled = phase !== 'answer';
    this.replay.hidden = phase === 'listen';
    if (phase === 'wrong' || phase === 'done') this.replay.focus();
  }
}
