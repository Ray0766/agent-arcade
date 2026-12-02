import courtyard from '../assets/courtyard-inspiration.webp';
import './home-courtyard-puzzle.css';

const startingPieces = [4, 0, 2, 1, 5, 3];
const words = {
  zh: {
    title: '院落实景拼图', close: '收起拼图', reference: '参考图', alt: '院落的石板路、小屋和空长椅。',
    instruction: '选一块，再点另一块交换位置。', selected: '再选一块交换，或再点这块取消。', done: '拼好了。石板路和长椅都接上了。',
    piece: (slot: number, tile: number) => `第${slot}格，拼片${tile}`,
  },
  en: {
    title: 'Courtyard puzzle', close: 'Put puzzle away', reference: 'Reference', alt: 'A stone path, a small house and empty benches in the courtyard.',
    instruction: 'Choose a piece, then choose another to swap them.', selected: 'Choose a second piece to swap, or select this one again to cancel.',
    done: 'Puzzle complete. The path and benches fit together.',
    piece: (slot: number, tile: number) => `Space ${slot}, piece ${tile}`,
  },
};

export class HomeCourtyardPuzzle {
  private readonly dialog = document.createElement('dialog');
  private readonly title = document.createElement('h2');
  private readonly closeButton = document.createElement('button');
  private readonly board = document.createElement('div');
  private readonly caption = document.createElement('figcaption');
  private readonly reference = document.createElement('img');
  private readonly completed = document.createElement('img');
  private readonly status = document.createElement('p');
  private readonly tiles = startingPieces.map((_, slot) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'home-puzzle-tile';
    button.onclick = () => this.pick(slot);
    return button;
  });
  private positions = startingPieces.slice();
  private selected: number | null = null;
  private table: string | null = null;
  private labels = words.en;

  constructor() {
    this.dialog.id = 'home-courtyard-puzzle';
    this.dialog.dataset.i18nVerbatim = '';
    this.dialog.setAttribute('aria-labelledby', 'home-puzzle-title');
    this.title.id = 'home-puzzle-title';
    this.closeButton.type = 'button';
    this.closeButton.id = 'home-puzzle-close';
    this.closeButton.onclick = () => this.close();
    const header = document.createElement('header');
    header.append(this.title, this.closeButton);

    const workingArea = document.createElement('div');
    workingArea.className = 'home-puzzle-area';
    this.board.className = 'home-puzzle-board';
    this.board.style.setProperty('--courtyard-image', `url("${courtyard}")`);
    const guide = document.createElement('figure');
    guide.append(this.reference, this.caption);
    this.reference.src = this.completed.src = courtyard;
    workingArea.append(this.board, guide);
    this.status.setAttribute('role', 'status');
    this.status.className = 'home-puzzle-status';
    this.dialog.append(header, workingArea, this.status);
    document.body.append(this.dialog);
  }

  get tableId() { return this.dialog.open ? this.table : null; }

  open(tableId: string) {
    if (this.dialog.open) return;
    this.table = tableId;
    this.labels = document.documentElement.lang.startsWith('zh') ? words.zh : words.en;
    this.title.textContent = this.labels.title;
    this.closeButton.textContent = this.labels.close;
    this.caption.textContent = this.labels.reference;
    this.reference.alt = this.completed.alt = this.labels.alt;
    this.positions = startingPieces.slice();
    this.selected = null;
    this.board.replaceChildren(...this.tiles);
    this.board.classList.remove('complete');
    this.render();
    this.dialog.showModal();
    this.tiles[0].focus({ preventScroll: true });
  }

  close() { if (this.dialog.open) this.dialog.close(); }
  dispose() { this.close(); this.dialog.remove(); }

  private pick(slot: number) {
    if (this.selected === null) {
      this.selected = slot;
    } else {
      [this.positions[this.selected], this.positions[slot]] = [this.positions[slot], this.positions[this.selected]];
      this.selected = null;
    }
    if (this.positions.every((piece, index) => piece === index)) {
      this.board.replaceChildren(this.completed);
      this.board.classList.add('complete');
      this.status.textContent = this.labels.done;
      this.closeButton.focus({ preventScroll: true });
    } else {
      this.render();
    }
  }

  private render() {
    this.status.textContent = this.selected === null ? this.labels.instruction : this.labels.selected;
    this.tiles.forEach((tile, slot) => {
      const piece = this.positions[slot];
      tile.style.backgroundPosition = `${piece % 3 * 50}% ${Math.floor(piece / 3) * 100}%`;
      tile.setAttribute('aria-label', this.labels.piece(slot + 1, piece + 1));
      tile.setAttribute('aria-pressed', String(this.selected === slot));
    });
  }
}
