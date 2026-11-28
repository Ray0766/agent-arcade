import * as T from 'three';
import { disposeObject3D } from '../assets/claude-geometry/core/dispose.ts';
import './pottery-close-preview.css';

export interface PotteryCloseOptions {
  title: string;
  closeLabel: string;
  model: () => T.Object3D;
  onClose?: () => void;
}

/** Read-only view for a freshly built pottery model. The preview owns that model. */
export class PotteryClosePreview {
  private readonly dialog = document.createElement('dialog');
  private readonly scene = new T.Scene();
  private readonly camera = new T.OrthographicCamera();
  private readonly observer = new ResizeObserver(() => this.draw());
  private renderer?: T.WebGLRenderer;
  private model?: T.Object3D;
  private closer?: () => void;
  private centre = new T.Vector3();
  private span = .3;
  private angle = .40;
  private dragX: number | null = null;

  constructor() {
    this.dialog.id = 'pottery-close-preview';
    this.dialog.dataset.i18nVerbatim = '';
    this.dialog.setAttribute('aria-labelledby', 'pottery-close-title');
    this.dialog.innerHTML = '<h2 id="pottery-close-title"></h2><canvas role="img"></canvas><div class="pottery-close-actions"><button type="button" class="quiet" data-turn="-1">←</button><button type="button" class="quiet" data-turn="1">→</button><button type="button" class="primary" id="pottery-close-return"></button></div>';
    const sun = new T.DirectionalLight('#fff1dc', 2.1);
    sun.position.set(1.2, 2, 1.4);
    this.scene.add(new T.HemisphereLight('#fff5e8', '#6b877c', 2), sun);
    document.body.append(this.dialog);
    this.dialog.querySelector<HTMLButtonElement>('#pottery-close-return')!.onclick = () => this.close();
    for (const button of this.dialog.querySelectorAll<HTMLButtonElement>('[data-turn]')) {
      button.onclick = () => this.turn(Number(button.dataset.turn) * .22);
    }
    this.dialog.addEventListener('keydown', event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      event.stopPropagation();
      this.turn(event.key === 'ArrowLeft' ? -.15 : .15);
    });
    this.dialog.addEventListener('close', () => { if (!this.active) this.close(); });
    this.canvas.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      this.dragX = event.clientX;
      this.canvas.setPointerCapture(event.pointerId);
    });
    this.canvas.addEventListener('pointermove', event => {
      if (!event.isPrimary || this.dragX === null) return;
      this.turn((event.clientX - this.dragX) * .012);
      this.dragX = event.clientX;
    });
    this.canvas.addEventListener('lostpointercapture', () => { this.dragX = null; });
  }

  private get canvas() { return this.dialog.querySelector('canvas')!; }
  get active() { return this.dialog.open; }

  open(options: PotteryCloseOptions) {
    if (this.active || document.querySelector('dialog[open]')) return false;
    const chinese = document.documentElement.lang.startsWith('zh');
    this.dialog.querySelector('h2')!.textContent = options.title;
    this.canvas.setAttribute('aria-label', options.title);
    this.dialog.querySelector('[data-turn="-1"]')!.setAttribute('aria-label', chinese ? '向左转' : 'Turn left');
    this.dialog.querySelector('[data-turn="1"]')!.setAttribute('aria-label', chinese ? '向右转' : 'Turn right');
    const close = this.dialog.querySelector<HTMLButtonElement>('#pottery-close-return')!;
    close.textContent = options.closeLabel;
    try {
      this.renderer ??= new T.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
      this.model = options.model();
      const bounds = new T.Box3().setFromObject(this.model);
      if (bounds.isEmpty()) throw new Error('Empty pottery preview');
      bounds.getCenter(this.centre);
      const size = bounds.getSize(new T.Vector3());
      this.span = Math.max(size.x, size.y, size.z) * .68;
      this.angle = .40;
      this.scene.add(this.model);
      this.dialog.showModal();
      this.observer.observe(this.canvas);
      this.draw();
      this.closer = options.onClose;
      close.focus({ preventScroll: true });
      return true;
    } catch {
      this.close();
      return false;
    }
  }

  close() {
    const onClose = this.closer;
    this.closer = undefined;
    this.observer.disconnect();
    this.dragX = null;
    if (this.model) { disposeObject3D(this.model); this.model = undefined; }
    if (this.active) this.dialog.close();
    onClose?.();
  }

  dispose() {
    this.close();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.dialog.remove();
  }

  private turn(by: number) {
    this.angle += by;
    this.draw();
  }

  private draw() {
    if (!this.active || !this.renderer || !this.model) return;
    const { width, height } = this.canvas.getBoundingClientRect();
    if (height < 1 || width < 1) return;
    const vertical = this.span * Math.max(1, height / width);
    const horizontal = vertical * width / height;
    this.camera.left = -horizontal; this.camera.right = horizontal;
    this.camera.top = vertical; this.camera.bottom = -vertical;
    this.camera.position.copy(this.centre).add(new T.Vector3(Math.sin(this.angle) * 2, .94, Math.cos(this.angle) * 2));
    this.camera.lookAt(this.centre);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.renderer.render(this.scene, this.camera);
  }
}

let sharedPreview: PotteryClosePreview | undefined;

/** The indoor shelf and courtyard share one native dialog and rendering context. */
export function potteryClosePreview() {
  return sharedPreview ??= new PotteryClosePreview();
}
