import sampleImage from '../assets/courtyard-inspiration.webp';
import flowerCornerImage from '../assets/courtyard-flower-corner.webp';
import type { BuildKind } from '../shared/planets.ts';
import { COURTYARD_PLANTINGS, type CourtyardPlanting } from '../shared/courtyard-plantings.ts';
import { localizedOption, localizeTree, setAttribute, setText } from './i18n.ts';
import './courtyard-inspiration.css';

const examples = [{
  title: 'Pathside welcome', image: sampleImage,
  alt: 'A flower pot and lantern beside the stone path, with a bench across the path.',
  items: [
    { kind: 'flowers', title: 'Flower pot', tip: 'Set it on the grass beside the path entrance.' },
    { kind: 'lamp', title: 'Lantern', tip: 'Set it farther along the same side, leaving room to walk.' },
    { kind: 'bench', title: 'Bench', tip: 'Set it opposite the lantern, facing the path.' },
  ],
}, {
  title: 'Flower-viewing corner', image: flowerCornerImage,
  alt: 'Coral and gold flowers, low stone edging and a golden tree frame the grass beside the courtyard path.',
  items: [
    { kind: 'bed', title: COURTYARD_PLANTINGS.bed.name, tip: 'After a friend is approved to visit, meet at this bed. The visitor can choose Arrange flowers together.' },
    { kind: 'edging', title: COURTYARD_PLANTINGS.edging.name, tip: 'Turn the trim along the grass edge. Keep the path and the front of both seats clear.' },
    { kind: 'golden-tree', title: COURTYARD_PLANTINGS['golden-tree'].name, tip: 'Set the taller tree behind the flowers. Leave open space around the pots.' },
    { kind: 'flowers', title: 'Flower pot', tip: 'Keep a pot within reach from the open grass so a visiting friend can water it.' },
  ],
}] as const;

export type CourtyardChoice = BuildKind | CourtyardPlanting;

export type CourtyardBedChoice = { id: string; distance: number };

export function createCourtyardInspiration(
  after: HTMLElement,
  choose: (kind: CourtyardChoice, another?: boolean) => void,
  previewBedPath: (id: string) => void,
) {
  const open = document.createElement('button');
  open.type = 'button';
  open.id = 'open-courtyard-inspiration';
  open.hidden = true;
  setText(open, 'Courtyard inspiration');
  after.after(open);

  const dialog = document.createElement('dialog');
  dialog.id = 'courtyard-inspiration';
  dialog.setAttribute('aria-labelledby', 'courtyard-inspiration-title');
  dialog.innerHTML = `
    <header>
      <div>
        <h2 id="courtyard-inspiration-title">Courtyard inspiration</h2>
        <p>Leave the stone path clear. Choose one object to preview it before placing it.</p>
      </div>
      <button type="button" class="close">×</button>
    </header>
    <div class="courtyard-inspiration-examples" role="group" aria-label="Courtyard examples"></div>
    <div class="courtyard-inspiration-layout">
      <img width="1000" height="625" loading="lazy">
      <div class="courtyard-inspiration-items"></div>
    </div>
  `;
  document.body.append(dialog);
  const close = dialog.querySelector<HTMLButtonElement>('.close')!;
  setAttribute(close, 'aria-label', 'Close courtyard inspiration');
  close.onclick = () => dialog.close();
  const photo = dialog.querySelector('img')!;
  const items = dialog.querySelector('.courtyard-inspiration-items')!;
  const selector = dialog.querySelector('.courtyard-inspiration-examples')!;
  let options: HTMLButtonElement[] = [];
  let available = false;
  let beds: readonly CourtyardBedChoice[] = [];
  const path = document.createElement('section');
  path.className = 'courtyard-inspiration-path';
  const pathLabel = document.createElement('label');
  const bed = document.createElement('select');
  bed.id = 'courtyard-bed-path-bed';
  pathLabel.htmlFor = bed.id;
  setText(pathLabel, 'Flower bed to connect');
  const preview = document.createElement('button');
  preview.type = 'button';
  preview.id = 'preview-courtyard-bed-path';
  setText(preview, 'Preview a stone branch');
  preview.onclick = () => { if (bed.value) previewBedPath(bed.value); };
  path.append(pathLabel, bed, preview);

  function updateBedChoices(next: readonly CourtyardBedChoice[]) {
    const chosen = bed.value;
    const chinese = document.documentElement.lang.startsWith('zh');
    const options = next.map(({ id, distance }, index) => localizedOption(
      chinese ? `白石花圃 ${index + 1}（约 ${distance} 米）` : `White stone flower bed ${index + 1} (about ${distance} m)`,
      id, false, false, true,
    ));
    bed.replaceChildren(...options);
    if (next.some(entry => entry.id === chosen)) bed.value = chosen;
  }
  let shown: typeof examples[number] = examples[0];
  const selectors = examples.map(example => {
    const button = document.createElement('button');
    button.type = 'button';
    setText(button, example.title);
    button.onclick = () => show(example);
    return button;
  });
  function show(example: typeof examples[number]) {
    shown = example;
    selectors.forEach((button, index) => button.setAttribute('aria-pressed', String(examples[index] === example)));
    photo.src = example.image;
    setAttribute(photo, 'alt', example.alt);
    options = example.items.flatMap(({ kind, title, tip }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.kind = kind;
      button.disabled = !available;
      const label = document.createElement('strong');
      setText(label, kind === 'bed'
        ? beds.length ? 'View saved white stone flower bed' : 'Preview white stone flower bed'
        : title);
      const description = document.createElement('span');
      setText(description, tip);
      button.append(label, description);
      button.onclick = () => choose(kind);
      if (kind !== 'bed' || !beds.length) return [button];
      const another = document.createElement('button');
      another.type = 'button';
      another.dataset.kind = 'another-bed';
      another.className = 'courtyard-inspiration-extra';
      another.disabled = !available;
      setText(another, 'Preview another white stone flower bed');
      another.onclick = () => choose('bed', true);
      return [button, another];
    });
    items.replaceChildren(...options);
    if (example === examples[1] && beds.length) {
      items.append(path);
      bed.disabled = preview.disabled = !available;
    }
  }
  selector.append(...selectors);
  show(examples[0]);
  localizeTree(dialog);
  open.onclick = () => { if (!open.hidden && !open.disabled && !dialog.open) dialog.showModal(); };
  return {
    close: () => dialog.close(),
    update(visible: boolean, canPlace: boolean, savedBeds: readonly CourtyardBedChoice[], canPreview: boolean) {
      available = canPlace;
      const hadBeds = beds.length > 0;
      const key = JSON.stringify(savedBeds);
      if (JSON.stringify(beds) !== key || (path.hidden === canPreview)) {
        beds = savedBeds;
        updateBedChoices(savedBeds);
        path.hidden = !canPreview;
        if (hadBeds !== !!beds.length) {
          const focusedKind = options.find(option => option === document.activeElement)?.dataset.kind;
          show(shown);
          if (focusedKind) options.find(option => option.dataset.kind === focusedKind)?.focus();
        }
      }
      open.hidden = !visible;
      open.disabled = !available;
      bed.disabled = preview.disabled = !available;
      for (const option of options) option.disabled = !available;
      if (!visible && dialog.open) dialog.close();
    },
  };
}
