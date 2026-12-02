import * as T from 'three';
import { disposeObject3D } from '../assets/claude-geometry/core/dispose.ts';
import { DEFAULT_HOME_POTTERY, HOME_POTTERY_GLAZES, sameHomePottery, type HomePottery } from '../shared/home.ts';
import { buildHomePottery } from './home-furniture-models.ts';
import './home-pottery-editor.css';

const labels = {
  zh: {
    title: '捏陶罐', preview: '陶罐立体预览', belly: '罐腹宽度', mouth: '罐口宽度', angle: '转动查看',
    glaze: '釉色', original: '原釉', celadon: '青瓷', terracotta: '陶土红',
    cancel: '取消', confirm: '确认陈列', unavailable: '暂时无法预览陶罐。请关闭后重试。',
  },
  en: {
    title: 'Shape a clay pot', preview: '3D pottery preview', belly: 'Belly width', mouth: 'Mouth width', angle: 'Turn to view',
    glaze: 'Glaze', original: 'Original glaze', celadon: 'Celadon', terracotta: 'Terracotta',
    cancel: 'Cancel', confirm: 'Display on shelf', unavailable: 'The pottery preview is unavailable. Close it and try again.',
  },
};

export class HomePotteryEditor {
  private readonly dialog = document.createElement('dialog');
  private readonly scene = new T.Scene();
  private readonly camera = new T.OrthographicCamera();
  private readonly observer = new ResizeObserver(() => this.draw());
  private renderer?: T.WebGLRenderer;
  private pot?: T.Object3D;
  private origin?: HTMLElement;
  private apply?: (pottery: HomePottery) => void;
  get active() { return this.dialog.open; }

  constructor() {
    this.dialog.id = 'home-pottery-editor';
    this.dialog.setAttribute('aria-labelledby', 'home-pottery-title');
    this.dialog.innerHTML = [
      '<header><h2 id="home-pottery-title" data-label="title"></h2></header>',
      '<div class="home-pottery-workbench">',
      '<div class="home-pottery-stage"><canvas id="home-pottery-preview" role="img"></canvas><p role="status" data-label="unavailable" hidden></p></div>',
      '<div class="home-pottery-controls">',
      '<label><span data-label="belly"></span><input id="home-pottery-belly" type="range" min="0" max="1" step=".01" autofocus></label>',
      '<label><span data-label="mouth"></span><input id="home-pottery-mouth" type="range" min="0" max="1" step=".01"></label>',
      '<label><span data-label="glaze"></span><select id="home-pottery-glaze"></select></label>',
      '<label><span data-label="angle"></span><input id="home-pottery-angle" type="range" min="-180" max="180" step="1"></label>',
      '</div></div><div class="home-pottery-actions"><button type="button" id="home-pottery-cancel" data-label="cancel"></button>',
      '<button type="button" id="home-pottery-confirm" data-label="confirm"></button></div>',
    ].join('');
    document.body.append(this.dialog);
    const sun = new T.DirectionalLight('#fff0d7', 2);
    sun.position.set(1, 1.8, 1.4);
    this.scene.add(new T.HemisphereLight('#fff5e8', '#697d75', 2), sun);
    for (const key of ['belly', 'mouth', 'glaze'] as const) this.control(key).addEventListener('input', () => this.refreshPot());
    this.control('angle').addEventListener('input', () => this.draw());
    this.control('cancel').addEventListener('click', () => this.close());
    this.control('confirm').addEventListener('click', () => {
      const pottery = this.value(), apply = this.apply;
      this.close();
      apply?.(pottery);
    });
    this.dialog.addEventListener('cancel', event => { event.preventDefault(); this.close(); });
    this.dialog.addEventListener('close', () => {
      if (this.active) return;
      this.close();
      this.origin?.focus({ preventScroll: true });
    });
  }

  open(pottery: HomePottery | undefined, locale: string, origin: HTMLElement, apply: (pottery: HomePottery) => void) {
    if (this.active) return;
    const language = labels[locale.startsWith('zh') ? 'zh' : 'en'];
    this.dialog.querySelectorAll<HTMLElement>('[data-label]').forEach(element => {
      element.textContent = language[element.dataset.label as keyof typeof language];
    });
    const glaze = this.control<HTMLSelectElement>('glaze');
    glaze.replaceChildren(...HOME_POTTERY_GLAZES.map(item => new Option(language[item], item)));
    const current = pottery ?? DEFAULT_HOME_POTTERY;
    this.control<HTMLInputElement>('belly').value = String(current.belly);
    this.control<HTMLInputElement>('mouth').value = String(current.mouth);
    this.control<HTMLInputElement>('angle').value = '0';
    glaze.value = current.glaze;
    this.origin = origin;
    this.apply = apply;
    this.dialog.showModal();
    const canvas = this.control<HTMLCanvasElement>('preview');
    const unavailable = this.dialog.querySelector<HTMLElement>('[role=status]')!;
    const confirm = this.control<HTMLButtonElement>('confirm');
    try {
      this.renderer ??= new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
      canvas.setAttribute('aria-label', language.preview);
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
      this.refreshPot();
      this.observer.observe(canvas);
      canvas.hidden = false;
      unavailable.hidden = true;
      confirm.disabled = false;
      this.draw();
    } catch {
      canvas.hidden = true;
      unavailable.hidden = false;
      confirm.disabled = true;
    }
  }

  close() {
    this.apply = undefined;
    this.observer.disconnect();
    if (this.pot) { disposeObject3D(this.pot); this.pot = undefined; }
    if (this.active) this.dialog.close();
  }

  dispose() {
    this.close();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.dialog.remove();
  }

  private control<E extends HTMLElement = HTMLElement>(name: string) {
    return this.dialog.querySelector<E>('#home-pottery-' + name)!;
  }
  private value(): HomePottery {
    return {
      belly: this.control<HTMLInputElement>('belly').valueAsNumber,
      mouth: this.control<HTMLInputElement>('mouth').valueAsNumber,
      glaze: this.control<HTMLSelectElement>('glaze').value as HomePottery['glaze'],
    };
  }
  private refreshPot() {
    if (!this.active || !this.renderer) return;
    if (this.pot) disposeObject3D(this.pot);
    const pottery = this.value();
    this.pot = buildHomePottery(sameHomePottery(pottery, DEFAULT_HOME_POTTERY) ? undefined : pottery);
    this.scene.add(this.pot);
    this.draw();
  }
  private draw() {
    if (!this.active || !this.renderer || !this.pot) return;
    const canvas = this.control<HTMLCanvasElement>('preview');
    const { width, height } = canvas.getBoundingClientRect();
    if (width < 1 || height < 1) return;
    const span = .243, yaw = T.MathUtils.degToRad(this.control<HTMLInputElement>('angle').valueAsNumber);
    this.camera.left = -span * width / height;
    this.camera.right = -this.camera.left;
    this.camera.top = span;
    this.camera.bottom = -span;
    this.camera.position.set(Math.sin(yaw) * .65, .42, Math.cos(yaw) * .65);
    this.camera.lookAt(0, .16, 0);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.renderer.render(this.scene, this.camera);
  }
}
