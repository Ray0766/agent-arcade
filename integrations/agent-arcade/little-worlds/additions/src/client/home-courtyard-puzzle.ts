import * as T from 'three';
import courtyard from '../assets/courtyard-inspiration.webp';
import { HOME_PUZZLE_START, type HomePuzzlePieces } from '../shared/home.ts';
import './home-courtyard-puzzle.css';

const words = {
  zh: {
    title: '院落实景拼图', close: '收起拼图', reference: '参考图', alt: '院落的石板路、小屋和空长椅。',
    instruction: '选一块，再点另一块交换位置。', selected: '再选一块交换，或再点这块取消。', done: '拼好了。石板路和长椅都接上了。',
    keep: '留在桌上', clear: '清空桌面', saving: '正在更新桌面…', failed: '未能更新桌面。请重试，或收起后重新打开。',
    piece: (slot: number, tile: number) => `第${slot}格，拼片${tile}`,
  },
  en: {
    title: 'Courtyard puzzle', close: 'Put puzzle away', reference: 'Reference', alt: 'A stone path, a small house and empty benches in the courtyard.',
    instruction: 'Choose a piece, then choose another to swap them.', selected: 'Choose a second piece to swap, or select this one again to cancel.',
    done: 'Puzzle complete. The path and benches fit together.',
    keep: 'Leave on the table', clear: 'Clear the table', saving: 'Updating the table…', failed: 'Could not update the table. Try again or close and reopen the puzzle.',
    piece: (slot: number, tile: number) => `Space ${slot}, piece ${tile}`,
  },
};

let displayImage: T.Texture | undefined;
export function savedWorkshopPuzzleUrl(tableId: string, digest: string) {
  return '/api/home/workshop-puzzle?' + new URLSearchParams({ tableId, version: digest });
}

type PuzzlePhoto = { digest: string; image: Blob; width: number; height: number };

export async function loadWorkshopPuzzlePhoto(url: string, signal: AbortSignal): Promise<PuzzlePhoto | null> {
  const response = await fetch(url,{cache:'no-store',signal});
  if (response.status===204) return null;
  const digest = /^"([a-f0-9]{64})"$/.exec(response.headers.get('etag')??'')?.[1];
  if (!response.ok || !digest || response.headers.get('content-type')!=='image/png') throw Error('Photo unavailable');
  const image=await response.blob(), bitmap=await createImageBitmap(image);
  try { return { digest,image,width:bitmap.width,height:bitmap.height }; }
  finally { bitmap.close(); }
}

export function buildHomePuzzleDisplay(pieces: HomePuzzlePieces, photoUrl?: string): T.Group {
  if (!photoUrl && !displayImage) {
    displayImage = new T.TextureLoader().load(courtyard);
    displayImage.colorSpace = T.SRGBColorSpace;
  }
  const board = new T.Group();
  const image=photoUrl ? new T.TextureLoader().load(photoUrl,texture=>{
    const {width,height}=texture.image as HTMLImageElement;
    if(width&&height)board.scale.z=(880/605)/(width/height);
  }) : displayImage!;
  if(photoUrl){image.colorSpace=T.SRGBColorSpace;image.userData.ownedResource=true;}
  const trayMaterial = new T.MeshStandardMaterial({ color: '#75523e', roughness: .9 });
  const pieceMaterial = new T.MeshStandardMaterial({ map: image, roughness: .85 });
  trayMaterial.userData.ownedResource = pieceMaterial.userData.ownedResource = true;
  const tray = new T.Mesh(new T.BoxGeometry(.436, .012, .304), trayMaterial);
  tray.position.y = .756;
  tray.receiveShadow = true;
  board.add(tray);
  pieces.forEach((piece, slot) => {
    const geometry = new T.PlaneGeometry(.132, .137);
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (piece % 3 + uv.getX(i)) / 3, (1 - Math.floor(piece / 3) + uv.getY(i)) / 2);
    }
    const tile = new T.Mesh(geometry, pieceMaterial);
    tile.rotation.x = -Math.PI / 2;
    tile.position.set((slot % 3 - 1) * .139, .763, (Math.floor(slot / 3) - .5) * .144);
    tile.receiveShadow = true;
    board.add(tile);
  });
  return board;
}

export class HomeCourtyardPuzzle {
  private readonly dialog = document.createElement('dialog');
  private readonly title = document.createElement('h2');
  private readonly closeButton = document.createElement('button');
  private readonly keepButton = document.createElement('button');
  private readonly clearButton = document.createElement('button');
  private readonly board = document.createElement('div');
  private readonly caption = document.createElement('figcaption');
  private readonly reference = document.createElement('img');
  private readonly completed = document.createElement('img');
  private readonly status = document.createElement('p');
  private readonly photoNote = document.createElement('p');
  private readonly tiles = HOME_PUZZLE_START.map((_, slot) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'home-puzzle-tile';
    button.onclick = () => this.pick(slot);
    return button;
  });
  private positions: HomePuzzlePieces = [...HOME_PUZZLE_START];
  private initial: Readonly<HomePuzzlePieces> = HOME_PUZZLE_START;
  private save?: (pieces: HomePuzzlePieces | null) => Promise<void>;
  private saving = false;
  private selected: number | null = null;
  private table: string | null = null;
  private labels = words.en;
  private zh = false;
  private photoUrl: string | null = null;
  private firstPhotoSave = false;

  constructor() {
    this.dialog.id = 'home-courtyard-puzzle';
    this.dialog.dataset.i18nVerbatim = '';
    this.dialog.setAttribute('aria-labelledby', 'home-puzzle-title');
    this.title.id = 'home-puzzle-title';
    this.closeButton.type = 'button';
    this.closeButton.id = 'home-puzzle-close';
    this.closeButton.onclick = () => this.close();
    this.dialog.oncancel = event => { if (this.saving) event.preventDefault(); };
    this.dialog.onclose = () => { if (!this.dialog.open) { this.save=undefined; this.releasePhoto(); } };
    this.keepButton.type = this.clearButton.type = 'button';
    this.keepButton.id = 'home-puzzle-keep';
    this.clearButton.id = 'home-puzzle-clear';
    this.keepButton.onclick = () => void this.persist([...this.positions]);
    this.clearButton.onclick = () => void this.persist(null);
    const header = document.createElement('header');
    header.append(this.title, this.closeButton);

    const workingArea = document.createElement('div');
    workingArea.className = 'home-puzzle-area';
    this.board.className = 'home-puzzle-board';
    this.board.style.setProperty('--courtyard-image', `url("${courtyard}")`);
    const guide = document.createElement('figure');
    this.photoNote.className = 'home-puzzle-photo-note';
    guide.append(this.reference, this.caption, this.photoNote);
    this.reference.src = this.completed.src = courtyard;
    workingArea.append(this.board, guide);
    this.status.setAttribute('role', 'status');
    this.status.className = 'home-puzzle-status';
    const footer = document.createElement('div');
    footer.className = 'home-puzzle-footer';
    const actions = document.createElement('div');
    actions.className = 'home-puzzle-actions';
    actions.append(this.clearButton, this.keepButton);
    footer.append(this.status, actions);
    this.dialog.append(header, workingArea, footer);
    document.body.append(this.dialog);
  }

  get tableId() { return this.dialog.open ? this.table : null; }

  open(tableId: string, saved: HomePuzzlePieces | undefined, save: (pieces: HomePuzzlePieces | null) => Promise<void>, photo?: Omit<PuzzlePhoto,'digest'>, roomCapture=false, allowClear=true) {
    if (this.dialog.open) return;
    this.releasePhoto();
    this.table = tableId;
    this.save = save;
    this.zh = document.documentElement.lang.startsWith('zh');
    this.labels = this.zh ? words.zh : words.en;
    this.title.textContent = photo ? (this.zh ? '我的照片拼图' : 'My photo puzzle') : this.labels.title;
    this.closeButton.textContent = this.labels.close;
    this.keepButton.textContent = this.labels.keep;
    this.clearButton.textContent = this.labels.clear;
    this.clearButton.hidden = !saved || !allowClear;
    this.caption.textContent = this.labels.reference;
    this.firstPhotoSave=!!photo&&!saved;
    this.photoNote.hidden=!photo;
    if(photo){
      this.photoUrl=URL.createObjectURL(photo.image);
      this.dialog.style.setProperty('--home-puzzle-aspect', `${photo.width} / ${photo.height}`);
      this.photoNote.textContent=saved
        ? (this.zh ? '这局继续用留桌时的原照片。' : 'This puzzle keeps the original photo you left on the table.')
        : roomCapture ? (this.zh ? '留在桌上后，即使重新布置房间，也会续用这张原图。' : 'Leave the puzzle on the table to keep this view even after rearranging the room.')
        : (this.zh ? '留在桌上会保留这张原图。首次留桌前若换照，需收起后从新照片开局。'
          : 'Leaving the puzzle on the table keeps this photo. If you replace the study photo first, reopen the puzzle to use the new one.');
    }
    const image=this.photoUrl??courtyard;
    this.board.style.setProperty('--courtyard-image', `url("${image}")`);
    this.reference.src = this.completed.src = image;
    this.reference.alt = this.completed.alt = photo ? (this.zh ? '本局照片原图' : 'Original puzzle photo') : this.labels.alt;
    this.initial = saved ?? HOME_PUZZLE_START;
    this.positions = [...this.initial];
    this.selected = null;
    this.render();
    this.dialog.showModal();
    (this.completed.isConnected ? this.closeButton : this.tiles[0]).focus({ preventScroll: true });
  }

  close() { if (this.dialog.open) this.dialog.close(); }
  dispose() { this.close(); this.releasePhoto(); this.dialog.remove(); }

  private releasePhoto() {
    if (!this.photoUrl) return;
    this.reference.removeAttribute('src');
    this.completed.removeAttribute('src');
    this.board.style.removeProperty('--courtyard-image');
    this.dialog.style.removeProperty('--home-puzzle-aspect');
    URL.revokeObjectURL(this.photoUrl);
    this.photoUrl=null;
  }

  private pick(slot: number) {
    if (this.saving) return;
    if (this.selected === null) {
      this.selected = slot;
    } else {
      [this.positions[this.selected], this.positions[slot]] = [this.positions[slot], this.positions[this.selected]];
      this.selected = null;
    }
    this.render();
    if (this.completed.isConnected) this.keepButton.focus({ preventScroll: true });
  }

  private render() {
    const complete = this.positions.every((piece, index) => piece === index);
    if (complete && !this.completed.isConnected) this.board.replaceChildren(this.completed);
    if (!complete && !this.tiles[0].isConnected) this.board.replaceChildren(...this.tiles);
    this.board.classList.toggle('complete', complete);
    this.status.textContent = complete
      ? (this.photoUrl ? (this.zh ? '拼好了。这是你留下的原照。' : 'Puzzle complete. Here is your original photo.') : this.labels.done)
      : this.selected === null ? this.labels.instruction : this.labels.selected;
    this.updateActions();
    this.tiles.forEach((tile, slot) => {
      const piece = this.positions[slot];
      tile.style.backgroundPosition = `${piece % 3 * 50}% ${Math.floor(piece / 3) * 100}%`;
      tile.setAttribute('aria-label', this.labels.piece(slot + 1, piece + 1));
      tile.setAttribute('aria-pressed', String(this.selected === slot));
    });
  }

  private updateActions() {
    this.closeButton.disabled = this.clearButton.disabled = this.saving;
    this.keepButton.disabled = this.saving || (!this.firstPhotoSave && this.positions.every((piece, index) => piece === this.initial[index]));
    for (const tile of this.tiles) tile.disabled = this.saving;
  }

  private async persist(pieces: HomePuzzlePieces | null) {
    if (this.saving || !this.save) return;
    this.saving = true;
    this.updateActions();
    this.status.textContent = this.labels.saving;
    try {
      await this.save(pieces);
      this.close();
    } catch (error) {
      this.status.textContent = this.labels.failed;
      if(error instanceof Error && error.message==='Clear the existing photo puzzle before keeping a different photo.')
        this.status.textContent=this.zh ? '另一张照片仍留在桌上。清掉使用原照片的桌面后，才能留这一张。' : error.message;
      if(error instanceof Error && error.message==='Your study photo changed before you left this puzzle on the table.')
        this.status.textContent=this.zh ? '书房照片已换，本局还未留桌。收起后可以用新照片开局。' : error.message;
    } finally {
      this.saving = false;
      this.updateActions();
    }
  }
}
