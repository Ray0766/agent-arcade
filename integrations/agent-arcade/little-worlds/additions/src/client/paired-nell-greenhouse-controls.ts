import type { NellSide, PairedNellMove, PairedNellView } from '../shared/paired-nell.ts';
import type { PairedNextStopMove } from '../shared/paired-next-stop.ts';
import { isNextStopAction, nextStopActions, nextStopCopy, nextStopMove, type NextStopAction } from './paired-next-stop-controls.ts';
import './paired-nell-greenhouse-controls.css';

type GreenhouseMove = Exclude<PairedNellMove, 'offer'>;
type LocalMove = GreenhouseMove | NextStopAction;
type Site = {interactive:boolean; nearby:boolean};
const moves:LocalMove[] = ['accept','decline','ready','plantCoral','plantGold','plant','water','place',...nextStopActions,'leave'];
const sides:NellSide[] = ['left','right'];
const opposing = (side:NellSide):NellSide => side === 'left' ? 'right' : 'left';
const text = (zh:string,en:string) => document.documentElement.lang.startsWith('zh') ? zh : en;
const sideName = (side:NellSide) => side === 'left' ? text('左盆','Left pot') : text('右盆','Right pot');
const flower = (color:'coral'|'gold') => color === 'coral' ? text('珊瑚苗','coral seedling') : text('金色苗','gold seedling');

export class PairedNellGreenhouseControls {
  private readonly panel = document.createElement('section');
  private readonly title = document.createElement('h2');
  private readonly status = document.createElement('p');
  private readonly feedback = document.createElement('p');
  private readonly tray = document.createElement('ul');
  private readonly pots = new Map<NellSide,{root:HTMLLIElement;label:HTMLElement;detail:HTMLElement}>();
  private readonly buttons = new Map<LocalMove, HTMLButtonElement>();
  private view?: PairedNellView;
  private site:Site = {interactive:false,nearby:false};
  private pending?: symbol;
  private error?: 'stale'|'failed';
  private painted = '';

  constructor(host:HTMLElement, private readonly actions:{
    send:(view:PairedNellView,move:GreenhouseMove)=>Promise<void>;
    restoreFocus:()=>void;
    nextStop?:(view:PairedNellView,move:PairedNextStopMove)=>Promise<void>;
  }) {
    this.panel.id = 'paired-nell-greenhouse';
    this.panel.hidden = true;
    this.panel.dataset.i18nVerbatim = '';
    this.title.id = 'paired-nell-heading';
    this.panel.setAttribute('aria-labelledby',this.title.id);
    this.status.setAttribute('role','status');
    this.feedback.setAttribute('role','status');
    this.feedback.className = 'paired-nell-feedback';
    this.tray.className = 'paired-nell-pots';
    for (const side of sides) {
      const root = document.createElement('li'), label = document.createElement('strong'), detail = document.createElement('span');
      root.id = `paired-nell-${side}`;
      root.append(label,detail);
      this.tray.append(root);
      this.pots.set(side,{root,label,detail});
    }
    const buttons = document.createElement('div');
    buttons.className = 'paired-nell-actions';
    for (const move of moves) {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = `paired-nell-${move}`;
      button.onclick = () => void this.act(move);
      this.buttons.set(move,button);
      buttons.append(button);
    }
    this.panel.addEventListener('keydown',event => {
      if (event.key===' ' || event.key==='Enter' || event.key==='Tab') event.stopPropagation();
    });
    this.panel.append(this.title,this.status,this.tray,this.feedback,buttons);
    host.append(this.panel);
  }

  frame(view:PairedNellView|undefined, site:Site) {
    if (view?.id !== this.view?.id) this.pending = undefined;
    if (view?.id !== this.view?.id || view?.version !== this.view?.version ||
        view?.nextStop?.revision !== this.view?.nextStop?.revision) this.error = undefined;
    this.view = view;
    this.site = site;
    this.paint();
  }

  private async act(move:LocalMove) {
    const view = this.view, button = this.buttons.get(move);
    if (!view || this.pending || !this.site.interactive || !button || button.hidden || button.getAttribute('aria-disabled')==='true') return;
    const ticket = this.pending = Symbol();
    this.error = undefined;
    this.paint();
    try {
      if (isNextStopAction(move)) await this.actions.nextStop?.(view,nextStopMove(move));
      else await this.actions.send(view,move);
    }
    catch (error) {
      if (this.pending===ticket && this.view?.id===view.id && this.view.version===view.version &&
          this.view.nextStop?.revision===view.nextStop?.revision) {
        this.error = error instanceof Error && 'status' in error && error.status===409 ? 'stale' : 'failed';
      }
    } finally {
      if (this.pending===ticket) { this.pending=undefined; this.paint(); }
    }
  }

  private paint() {
    const view = this.view;
    if (!view) {
      const heldFocus = this.panel.contains(document.activeElement);
      this.panel.hidden = true;
      this.painted = '';
      if (heldFocus) this.actions.restoreFocus();
      return;
    }
    const key = JSON.stringify([document.documentElement.lang,view,this.site,!!this.pending,this.error]);
    if (key===this.painted) return;
    this.painted = key;
    const focused = this.panel.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    const own = view[view.side], otherSide = opposing(view.side), other = view[otherSide];
    const atNell = view.atNell && this.site.nearby;
    const working = view.phase==='planting' || view.phase==='watering' || view.phase==='done';
    const choices = new Map<LocalMove,string>();
    let status:string;
    switch (view.phase) {
      case 'offered':
        if (view.side==='right') {
          choices.set('accept',text('同意一起去','Join your companion'));
          choices.set('decline',text('谢绝','Decline'));
          status=text('同伴邀你一起去温室，帮奈尔配一盘双色分株。','Your companion invited you to help Nell make a two-colour tray.');
        } else status=text('等同伴答复。','Waiting for your companion to answer.');
        break;
      case 'walking':
        if (atNell && !view.myReady) choices.set('ready',text('我到苗台了','I’m at the bench'));
        status = view.myReady ? text('你已就位，等同伴到苗台。','You’re ready. Wait for your companion.') : atNell
          ? text('到奈尔的苗台了。就位后一起动手。','You’re at Nell’s bench. Get ready to work together.')
          : text('顺码头的「温室巷」牌走右岔，过 Sol，到戴草帽的奈尔苗台。','Follow the dock sign onto Glasshouse Lane. Take the right fork past Sol to Nell at the bench.');
        break;
      case 'planting':
        if (own.color) status=text('你已经移好自己的苗，等同伴动手。','Your seedling is in its pot. Wait for your companion to plant theirs.');
        else if (view.side==='left') {
          if (atNell) {
            choices.set('plantCoral',text('移入珊瑚苗','Plant coral seedling'));
            choices.set('plantGold',text('移入金色苗','Plant gold seedling'));
          }
          status=text('选一种花苗，移进你的左盆。','Choose a colour and plant it in your left pot.');
        } else if (other.color) {
          const color = flower(other.color==='coral'?'gold':'coral');
          if (atNell) choices.set('plant',text(`移入${color}`,`Plant the ${color}`));
          status=text(`同伴移好了左盆。把${color}移进你的右盆。`,`Your companion planted the left pot. Move the ${color} into your right pot.`);
        } else status=text('等同伴先给左盆选色并移苗。','Wait for your companion to choose and plant the left pot.');
        break;
      case 'watering':
        if (!other.wet && atNell) choices.set('water',text(`浇${sideName(otherSide)}`,`Water the ${sideName(otherSide).toLowerCase()}`));
        status=other.wet ? text('你已浇好同伴的盆。等同伴给你的盆浇水。','You watered your companion’s pot. Wait for them to water yours.')
          : text(`给同伴的${sideName(otherSide)}浇水。`,`Water your companion’s ${sideName(otherSide).toLowerCase()}.`);
        break;
      case 'done': {
        const nextStop = nextStopCopy(this.actions.nextStop && atNell ? view.nextStop : undefined, document.documentElement.lang.startsWith('zh'));
        status=text('奈尔：两色都栽好、浇过了。一起看看这盘苗吧。','Nell: Both colours are planted and watered. See how the tray turned out.');
        const placed = view.placement;
        if (placed) {
          if (placed.left && placed.right) status=text('两盆都摆在奈尔门前了。下次和这位同伴来，还能认出它们。','Both pots are outside Nell’s door. You can see them again when you return with this companion.');
          else if (placed[view.side]) status=text('你的盆已摆好。等同伴把另一盆端来。','Your pot is outside. Wait for your companion to bring theirs.');
          else if (placed[otherSide]) status=text('同伴的盆已摆好。现在可以把你这盆端去门旁。','Your companion’s pot is outside. You can bring yours to the door.');
          else status=text('奈尔：两盆都浇好了。愿意的话，各自把自己那盆摆到门旁。','Nell: Both pots are watered. If you’d like, each of you can put your own pot by the door.');
          if (placed.canPlace && atNell) choices.set('place',text('把我的盆摆到门前','Place my pot outside'));
        }
        if (nextStop.status) status += ' ' + nextStop.status;
        for (const [move,label] of nextStop.actions) choices.set(move,label);
        break;
      }
    }
    if (!(view.phase==='offered' && view.side==='right')) choices.set('leave',view.phase==='done'
      ? text('回到街上','Back to the street') : text('退出双人分株','Leave shared planting'));
    if (working && view.phase!=='done' && !atNell) status=text('走回奈尔的苗台旁继续。','Return to Nell’s bench to continue.');

    this.panel.hidden = false;
    this.panel.dataset.phase = view.phase;
    this.panel.dataset.side = view.side;
    this.panel.classList.toggle('at-workbench',working && atNell);
    this.title.textContent = text('一起帮奈尔分株','Help Nell together');
    this.status.textContent = status;
    this.tray.hidden = !working;
    for (const [side,pot] of this.pots) {
      const contribution = view[side], mine = side===view.side;
      pot.root.dataset.color = contribution.color ?? '';
      pot.root.dataset.wet = String(contribution.wet);
      pot.root.dataset.placed = String(!!view.placement?.[side]);
      pot.label.textContent = text(`${sideName(side)} · ${mine?'你':'同伴'}`,`${sideName(side)} · ${mine?'You':'Companion'}`);
      const wet = contribution.wet ? text(mine?'同伴已浇':'你已浇',mine?'Watered by companion':'Watered by you') : text('待浇','Needs water');
      pot.detail.textContent = view.placement?.[side] && contribution.color
        ? text(`${flower(contribution.color)} · 已摆门前`,`${flower(contribution.color)} · Outside the door`)
        : contribution.color ? `${flower(contribution.color)} · ${wet}` : text('待移苗','Awaiting seedling');
    }
    this.feedback.hidden = !this.error;
    this.feedback.textContent = this.error === 'stale' ? text('进度已更新，请按当前提示继续。','The tray has changed. Follow the current instructions.')
      : this.error ? text('操作暂未确认，请再试。','The action was not confirmed. Try again.') : '';
    const preferred = [...choices.keys()][0];
    for (const [move,button] of this.buttons) {
      const label = choices.get(move);
      button.hidden = !this.site.interactive || !label;
      button.setAttribute('aria-disabled',String(!!this.pending || button.hidden));
      button.classList.toggle('primary',preferred===move && move!=='next-withdraw');
      if (label) button.textContent = label;
    }
    if (focused?.hidden) {
      const next = preferred && this.buttons.get(preferred);
      if (next && !next.hidden) next.focus({preventScroll:true});
      else this.actions.restoreFocus();
    }
  }
}
