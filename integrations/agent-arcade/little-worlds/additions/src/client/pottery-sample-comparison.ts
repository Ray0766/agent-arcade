import type { PotterySample } from '../shared/courtyard-pottery-sample.ts';
import { describePottery, mountPottery } from './courtyard-pottery-controls.ts';

export function showSampleComparison(host: HTMLElement, kept: PotterySample, offered: PotterySample,
  cancel: () => void, confirm: () => void) {
  const zh = document.documentElement.lang.startsWith('zh');
  const panel = document.createElement('section'), title = document.createElement('h2');
  panel.id = 'pottery-sample-comparison';
  panel.dataset.i18nVerbatim = '';
  title.id = 'pottery-sample-comparison-title';
  title.textContent = zh ? '要换一份陶罐样题吗？' : 'Replace your pottery sample?';
  panel.setAttribute('aria-labelledby', title.id);
  const pieces = document.createElement('div'), actions = document.createElement('div');
  pieces.className = 'pottery-sample-pieces';
  const note = document.createElement('p');
  note.textContent = zh ? '换领后，捏罐时会对照新样。已做好的陶罐仍在原架上。' :
    'Use the new reference next time you shape a pot. Finished pots stay on their shelves.';
  const keep = document.createElement('button'), replace = document.createElement('button');
  keep.type = replace.type = 'button';
  keep.id = 'pottery-sample-cancel'; replace.id = 'pottery-sample-replace';
  keep.textContent = zh ? '保留原样' : 'Keep my sample';
  replace.textContent = zh ? '确认换领新样' : 'Replace with new sample';
  keep.onclick = cancel; replace.onclick = confirm;
  actions.append(keep, replace);
  panel.append(title, pieces, note, actions);
  host.append(panel);
  const cleanups: Array<() => void> = [];
  function addPiece(label: string, sample: PotterySample) {
    const figure = document.createElement('figure'), head = document.createElement('strong');
    const canvas = document.createElement('canvas'), caption = document.createElement('figcaption');
    head.textContent = label;
    caption.textContent = describePottery(sample.pottery);
    canvas.setAttribute('aria-hidden', 'true');
    figure.append(head, canvas, caption);
    pieces.append(figure);
    const dispose = mountPottery(canvas, sample.pottery);
    if (dispose) cleanups.push(dispose);
  }
  addPiece(zh ? '我收的原样' : 'My current sample', kept);
  addPiece(zh ? '木牌上的新样' : 'New sample on offer', offered);
  keep.focus({preventScroll:true});
  return {
    sending() { keep.disabled = replace.disabled = true; },
    close() {
      for (const dispose of cleanups) dispose();
      panel.remove();
    },
  };
}
