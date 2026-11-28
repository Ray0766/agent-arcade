import type { Object3D } from 'three';
import { setNellBedGrowth } from './courtyard-planting-art.ts';
import { NELL_FLOWERS, type NellFlower } from '../shared/nell-seedlings.ts';
import type { NellCutSprigRecord } from '../shared/nell-cut-sprig.ts';
import type { NellGardenPlant } from '../shared/nell-home-garden.ts';
import type { PlacedObject } from '../shared/planets.ts';
import { type VisitorWatering, type WateringBedCell } from './visitor-watering.ts';
import './nell-home-garden-controls.css';

type Site = {
  planetId: string;
  visitEpoch: number;
  objects: readonly PlacedObject[];
  plants: readonly NellGardenPlant[];
};
type Aim = { planetId: string; visitEpoch: number; objectId: string; objectVersion: number; cell: 1|2; expectedRevision: number };
type Command =
  | (Aim & ({action: 'plant'; color: NellFlower} | {action: 'begin'|'cut'} | {action: 'finish'; roundId: string}))
  | {action: 'cancel'; roundId: string};
type Reply = {plants?: NellGardenPlant[]; roundId?: string; harvest?: NellCutSprigRecord};
type Operation = {key: string; cell: WateringBedCell; aim: Aim; phase: 'begin'|'pour'|'write'; roundId?: string};
const keyOf = (cell: Pick<WateringBedCell, 'objectId'|'cell'>) => cell.objectId + '/' + cell.cell;
const siteKey = (site: Site | null) => site ? site.planetId+'/'+site.visitEpoch : '';
const sameCell = (a: WateringBedCell | null, b: WateringBedCell) => !!a &&
  a.objectId === b.objectId && a.objectVersion === b.objectVersion && a.cell === b.cell;
function text(zh: string, en: string) {return document.documentElement.lang.startsWith('zh') ? zh : en;}

export class NellHomeGardenControls {
  private readonly root = document.createElement('section');
  private readonly heading = document.createElement('h2');
  private readonly status = document.createElement('p');
  private readonly actions = document.createElement('div');
  private site: Site | null = null;
  private key = '';
  private ready = false;
  private colors: readonly NellFlower[] = [];
  private plants = new Map<string, NellGardenPlant>();
  private rendered = new Map<string, {model: Object3D; plant: NellGardenPlant}>();
  private reading?: AbortController;
  private readingHeld?: AbortController;
  private op?: Operation;
  private error = '';
  private painted = '';
  private held: NellCutSprigRecord | null = null;
  private discardOpen = false;
  private discarding = false;
  get sprig() { return this.held?.color ?? null; }

  constructor(host: HTMLElement, private readonly watering: VisitorWatering, private readonly transport: {
    read(signal: AbortSignal): Promise<{colors: NellFlower[]; plants: NellGardenPlant[]}>;
    readHeld(signal: AbortSignal): Promise<{held: NellCutSprigRecord | null}>;
    discard(sprigId: string): Promise<{held: null}>;
    flush(): Promise<void>;
    write(command: Command): Promise<Reply>;
  }) {
    this.root.id = 'nell-home-garden';
    this.root.dataset.i18nVerbatim = '';
    this.heading.id = 'nell-home-garden-title';
    this.root.setAttribute('aria-labelledby',this.heading.id);
    this.status.setAttribute('role','status');
    this.root.hidden = true;
    this.root.append(this.heading,this.status,this.actions);
    host.append(this.root);
  }

  frame(site: Site | null, ready: boolean) {
    const key = siteKey(site);
    if (key !== this.key) {
      this.stop();
      this.op = undefined;
      this.reading?.abort();
      this.readingHeld?.abort();
      this.colors = [];
      this.plants.clear();
      this.held = null;
      this.discardOpen = this.discarding = false;
      this.error = '';
      this.key = key;
      this.site = site;
      if (site) { void this.read(); void this.readHeld(); }
    }
    this.site = site;
    this.ready = ready;
    if (!ready) this.discardOpen = false;
    if (!ready || this.op?.phase === 'pour' && !this.watering.snapshot().active) this.stop();
    this.paint();
  }

  displayed(site: Site) {
    if (siteKey(site) !== this.key || !this.plants.size) return site.plants;
    const rows = new Map(site.plants.map(plant=>[keyOf(plant),plant]));
    const ids = new Set(site.objects.map(object=>object.id));
    for (const [key,plant] of this.plants) {
      if (ids.has(plant.objectId) && (rows.get(key)?.revision ?? 0) < plant.revision) rows.set(key,plant);
    }
    return [...rows.values()];
  }

  render(site: Site | null, getModel: (objectId: string) => Object3D | undefined) {
    const next = new Map<string, {model: Object3D; plant: NellGardenPlant}>();
    for (const plant of site ? this.displayed(site) : []) {
      const model = getModel(plant.objectId);
      if (!model) continue;
      const id = keyOf(plant), old = this.rendered.get(id);
      if (old?.model !== model || old.plant.revision !== plant.revision ||
          old.plant.stage !== plant.stage || old.plant.color !== plant.color) setNellBedGrowth(model,plant.cell,plant);
      next.set(id,{model,plant});
    }
    for (const [id,old] of this.rendered) {
      if (old.model.parent && next.get(id)?.model !== old.model) setNellBedGrowth(old.model,old.plant.cell,null);
    }
    this.rendered = next;
  }

  /** Abandon the in-progress action even when there are no more scene frames. */
  stop() {
    const op = this.op;
    if (op?.phase !== 'write') this.op = undefined;
    if (op?.roundId && op.phase === 'pour') this.cancelRound(op.roundId);
    this.watering.clearOwnBed();
  }

  private cancelRound(roundId: string) {
    void this.transport.write({action:'cancel',roundId}).catch(()=>{});
  }

  private async read() {
    this.reading?.abort();
    const request = this.reading = new AbortController();
    try {
      const data = await this.transport.read(request.signal);
      if (request !== this.reading || request.signal.aborted) return;
      this.colors = NELL_FLOWERS.filter(color=>data.colors.includes(color));
      this.merge(data.plants);
    } catch {}
  }

  private merge(rows: readonly NellGardenPlant[]) {
    for (const row of rows) {
      const id = keyOf(row);
      if ((this.plants.get(id)?.revision ?? 0) <= row.revision) this.plants.set(id,row);
    }
  }

  private async readHeld() {
    this.readingHeld?.abort();
    const request = this.readingHeld = new AbortController();
    try {
      const data = await this.transport.readHeld(request.signal);
      if (this.readingHeld === request && !request.signal.aborted) this.held = data.held;
    } catch { /* a successful later read or cut will populate the private slot */ }
  }

  private async discard() {
    const held = this.held, key = this.key;
    if (!this.ready || !held || !this.discardOpen || this.op || this.discarding) return;
    this.discarding = true;
    this.readingHeld?.abort();
    try {
      const data = await this.transport.discard(held.id);
      if (this.key === key && this.held?.id === held.id) this.held = data.held;
    } catch {
      if (this.key === key) {
        this.error = text('暂时无法确认是否放下，请查看手中的枝条。','Could not confirm discarding. Check the sprig in your hand.');
        void this.readHeld();
      }
    } finally {
      if (this.key === key) this.discarding = this.discardOpen = false;
      this.paint();
    }
  }

  private selectedPlant(cell: WateringBedCell) {
    return this.site && this.displayed(this.site).find(plant=>plant.objectId===cell.objectId && plant.cell===cell.cell);
  }

  private stillHere(op: Operation) {
    return op === this.op && this.site && this.key === op.key &&
      this.site.objects.some(object=>object.id===op.cell.objectId && object.version===op.cell.objectVersion);
  }

  private async apply(action: 'begin'|'plant'|'cut', color?: NellFlower) {
    const cell = this.watering.ownBedCell, site = this.site;
    if (!this.ready || this.op || this.discarding || !site || !cell || (cell.cell !== 1 && cell.cell !== 2)) return;
    const plant = this.selectedPlant(cell);
    if (action==='plant' ? !!plant || !color || !this.colors.includes(color) :
        !plant || (action==='cut' ? plant.stage!=='bloom' || !!this.held : plant.stage==='bloom')) return;
    this.error = '';
    const aim: Aim = {planetId: site.planetId,visitEpoch: site.visitEpoch,objectId: cell.objectId,
      objectVersion: cell.objectVersion,cell: cell.cell,expectedRevision: plant?.revision ?? 0};
    const op: Operation = {key:this.key,cell,aim,phase:'begin'};
    this.op = op;
    try {
      await this.transport.flush();
      if (!this.stillHere(op) || !this.ready || !sameCell(this.watering.ownBedCell,cell)) return;
      if (action !== 'begin') op.phase = 'write';
      if (action === 'cut') this.readingHeld?.abort();
      const command: Command = action === 'plant' && color ? {...aim,action,color} : {...aim,action:action==='cut'?'cut':'begin'};
      const reply = await this.transport.write(command);
      if (!this.stillHere(op)) {
        if (reply.roundId) this.cancelRound(reply.roundId);
        return;
      }
      if (reply.plants) this.merge(reply.plants);
      if (action === 'begin' && reply.roundId) {
        op.roundId = reply.roundId;
        if (!this.ready || !this.watering.pourOwnBed(cell,()=>void this.finish(op))) {
          this.cancelRound(reply.roundId);
          return;
        }
        op.phase = 'pour';
      } else if (reply.harvest) this.held = reply.harvest;
    } catch (error) {
      if (this.stillHere(op)) {
        this.failed(error);
        if (action === 'cut') void this.readHeld();
      }
    } finally {
      if (this.op === op && op.phase !== 'pour') this.op = undefined;
      this.paint();
    }
  }

  private async finish(op: Operation) {
    if (!op.roundId || !this.ready || !this.stillHere(op)) {
      if (op.roundId) this.cancelRound(op.roundId);
      if (this.op===op) this.op=undefined;
      return;
    }
    op.phase = 'write';
    try {
      const reply = await this.transport.write({...op.aim,action:'finish',roundId:op.roundId});
      if (this.stillHere(op) && reply.plants) this.merge(reply.plants);
    } catch (error) {
      this.cancelRound(op.roundId);
      if (this.stillHere(op)) this.failed(error);
    } finally {
      if (this.op === op) this.op = undefined;
      this.paint();
    }
  }

  private failed(error: unknown) {
    this.error = error instanceof Error && 'status' in error && error.status===409
      ? text('花圃状态有变化，请重新选格。','The bed changed. Choose a cell again.')
      : text('暂时无法保存，请重新选格再试。','Could not save. Choose a cell and try again.');
    this.watering.clearOwnBed();
    void this.read();
  }

  private paint() {
    const cell = this.watering.ownBedCell;
    const plant = cell ? this.selectedPlant(cell) : undefined;
    const afford = this.ready && this.watering.canChooseOwnBed && !!(this.colors.length || plant || this.plants.size || this.site?.plants.length);
    const visible = this.key && (afford || !!this.op || this.ready && !!this.held);
    this.root.hidden = !visible;
    const title = text('奈尔分株','Nell’s cuttings');
    const key = JSON.stringify([title,visible,afford,cell,plant,this.colors,this.op?.phase,this.watering.picking,this.held,this.discardOpen,this.discarding,this.error]);
    if (!visible || key === this.painted) return;
    this.painted = key;
    this.heading.textContent = title;
    this.status.textContent = this.discardOpen ? text('放下后，这枝就不能带进书房。','You will leave this sprig behind.') :
      this.error || (this.op?.phase === 'pour' ? text('正在浇水','Watering the cutting') :
      this.op ? text('正在确认…','Checking…') :
      cell ? (plant?.stage === 'bloom' ? text(`第 ${cell.cell} 格 · 已开花`,`Cell ${cell.cell} · In bloom`) :
        plant?.stage === 'root' ? text(`第 ${cell.cell} 格 · 留根可再浇`,`Cell ${cell.cell} · Roots can grow again`) :
        plant ? text(`第 ${cell.cell} 格 · 嫩叶`,`Cell ${cell.cell} · Sprout`) : text(`第 ${cell.cell} 格`,`Cell ${cell.cell}`)) :
      this.watering.picking ? text('点击要照料的白石花圃格。','Click a white-stone bed cell.') : '');
    const focused = (document.activeElement as HTMLElement | null)?.dataset.nellAction;
    const buttons: HTMLButtonElement[] = [];
    const add = (id:string, label:string, run:()=>void, primary=false) => {
      const button = document.createElement('button');
      button.id='nell-garden-'+id;
      button.dataset.nellAction=id;
      button.type='button';
      button.classList.toggle('primary',primary);
      button.disabled=this.discarding;
      button.textContent=label;
      button.onclick=run;
      buttons.push(button);
    };
    if (this.discardOpen) {
      add('cancel-discard',text('留下这枝','Keep this sprig'),()=>{this.discardOpen=false;});
      add('confirm-discard',text('确认放下','Put it down'),()=>void this.discard());
    } else if (this.op?.phase === 'pour') add('stop',text('停止浇水','Stop watering'),()=>this.stop());
    else if (this.op?.phase === 'begin') add('stop',text('取消','Cancel'),()=>this.stop());
    else if (!this.op && afford) {
      if (this.watering.picking) add('stop',text('取消选格','Cancel selection'),()=>this.stop());
      else if (!cell) add('choose',text('选花圃格','Choose a bed cell'),()=>{this.error='';this.watering.chooseOwnBed();},true);
      else {
        if (plant?.stage === 'bloom') {
          if (!this.held) add('cut',text('剪一枝','Cut a sprig'),()=>void this.apply('cut'),true);
        }
        else if (plant) add('water',text('浇这格分株','Water this cutting'),()=>void this.apply('begin'),true);
        else for (const color of this.colors) add(color,
          color === 'coral' ? text('种珊瑚色分株','Plant coral cutting') : text('种金色分株','Plant gold cutting'),
          ()=>void this.apply('plant',color),true);
        add('choose',text('换一格','Choose another cell'),()=>this.watering.chooseOwnBed());
        add('stop',text('收起','Close'),()=>this.stop());
      }
    }
    if (this.held && !this.op && !this.discardOpen && this.ready) {
      const heldColor=this.held.color==='gold'?text('金色','gold'):text('珊瑚色','coral');
      this.status.textContent=[this.status.textContent,text(`手中的${heldColor}枝条可带进书房。`,`Take the ${heldColor} sprig to your study.`)].filter(Boolean).join(' ');
      add('put-away',text('放下这枝（不留到书房）','Put down this sprig'),()=>{this.discardOpen=true;});
    }
    this.actions.replaceChildren(...buttons);
    if (focused) (buttons.find(button=>button.dataset.nellAction===focused) ?? buttons[0])?.focus({preventScroll:true});
  }
}
