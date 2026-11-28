import { workshopPhotoCommission, type WorkshopPhotoClue } from './workshop-photo-commission.ts';
import './workshop-resident-task.css';

type Resident = { id: string; name: string };
type Visit = { scope: string; targetId: string };
type Task = WorkshopPhotoClue & { name: string };

export class WorkshopResidentTask {
  private task: Task | null = null;
  private completedVisit: string | null = null;
  private readonly nearby = document.createElement('div');
  private readonly clue = document.createElement('button');
  private readonly show = document.createElement('button');
  private readonly thanks = document.createElement('figure');
  private readonly picture = document.createElement('img');
  private readonly caption = document.createElement('figcaption');
  private readonly reminder = document.createElement('section');
  private readonly note = document.createElement('p');
  private readonly cancel = document.createElement('button');
  private displayed: { url: string; until: number; task: Task } | null = null;
  private lastPaint = '';

  constructor(host: HTMLElement, cameraEntry: HTMLElement, private readonly actions: {
    visit: () => Visit | null;
    nearby: (keeper?: string) => Resident | null;
    keepsClue: (id: string) => boolean;
    thank: (id: string) => boolean;
    notice: (text: string) => void;
  }) {
    this.nearby.id = 'workshop-resident-action';
    this.nearby.dataset.i18nVerbatim = '';
    this.nearby.hidden = true;
    this.reminder.id = 'workshop-resident-reminder';
    this.reminder.dataset.i18nVerbatim = '';
    this.reminder.hidden = true;
    for (const [button, id] of [[this.clue, 'workshop-resident-clue'], [this.show, 'workshop-resident-show'],
      [this.cancel, 'workshop-resident-cancel']] as const) {
      button.id = id;
      button.type = 'button';
    }
    this.clue.className = this.show.className = 'primary';
    this.thanks.id = 'workshop-resident-thanks';
    this.thanks.hidden = true;
    this.caption.setAttribute('role', 'status');
    this.thanks.append(this.picture, this.caption);
    this.nearby.append(this.clue, this.show, this.thanks);
    host.append(this.nearby);
    this.reminder.append(this.note, this.cancel);
    cameraEntry.after(this.reminder);
    this.clue.onclick = () => this.takeClue();
    this.show.onclick = () => this.present();
    this.cancel.onclick = () => {
      if (!this.task) return;
      this.end();
      this.actions.notice(this.zh ? '已放下工坊线索。' : 'You put away the workshop clue.');
    };
  }

  private get zh() { return document.documentElement.lang.startsWith('zh'); }
  get showingReceipt() { return this.displayed !== null; }

  private end() {
    this.task = null;
    workshopPhotoCommission.clear();
  }

  private clearThanks() {
    if (!this.displayed) return;
    URL.revokeObjectURL(this.displayed.url);
    this.picture.removeAttribute('src');
    this.caption.textContent = '';
    this.displayed = null;
  }

  private takeClue() {
    if (this.clue.hidden || this.task) return;
    const visit = this.actions.visit();
    const resident = this.actions.nearby();
    if (!visit || visit.scope === this.completedVisit || !resident || resident.id !== this.clue.dataset.keeper) return;
    this.task = { ...visit, residentId: resident.id, name: resident.name };
    workshopPhotoCommission.issue(this.task);
    this.actions.notice(this.zh
      ? `${resident.name}：沿石板路到岔口，拍下有外梯的二层工坊的木栏杆，再带回来给我看。`
      : `${resident.name}: Follow the stone path to the fork. Photograph the upper wooden railing of the workshop with the outside stairs, then bring it back to me.`);
  }

  private present() {
    const task = this.task;
    if (this.show.hidden || !task) return;
    const visit = this.actions.visit();
    if (visit?.scope !== task.scope || visit.targetId !== task.targetId ||
        !workshopPhotoCommission.canShow(task.scope, task.residentId) || !this.actions.thank(task.residentId)) return;
    const photo = workshopPhotoCommission.takeForResident(task.scope, task.residentId);
    if (!photo) return;
    this.task = null;
    this.completedVisit = task.scope;
    const url = URL.createObjectURL(photo);
    this.displayed = { url, until: performance.now() + 5500, task };
    this.picture.src = url;
    this.picture.alt = this.zh ? '工坊二楼木栏杆的照片' : 'Photo of the upper wooden workshop railing';
    this.caption.textContent = this.zh ? `${task.name}：拍到木栏杆啦，谢谢你带回来给我看！`
      : `${task.name}: You caught the wooden railing! Thanks for bringing the photo back to me.`;
  }

  frame(scope: string | null, activeTarget: string | null, exploring: boolean) {
    if (this.completedVisit !== scope) this.completedVisit = null;
    if (this.displayed && (this.displayed.task.scope !== scope || this.displayed.task.targetId !== activeTarget || !exploring ||
        performance.now() >= this.displayed.until || !this.actions.keepsClue(this.displayed.task.residentId))) {
      this.clearThanks();
    }
    const previous = this.task;
    if (previous && (previous.scope !== scope || previous.targetId !== activeTarget ||
        !this.actions.keepsClue(previous.residentId))) {
      this.end();
      if (previous.scope === scope) this.actions.notice(this.zh ? '这条工坊线索已结束。' : 'The workshop clue has ended.');
    }
    const task = this.task;
    const ready = !!task && workshopPhotoCommission.canShow(task.scope, task.residentId);
    const ask = !task && scope && scope !== this.completedVisit ? this.actions.nearby() : null;
    const giver = ask && this.actions.visit() ? ask : null;
    const show = ready && !!this.actions.nearby(task.residentId);
    const key = JSON.stringify([this.zh, giver?.id, giver?.name, task?.name, ready, show, !!this.displayed]);
    if (key === this.lastPaint) return;
    this.lastPaint = key;
    this.nearby.hidden = !giver && !show && !this.displayed;
    this.thanks.hidden = !this.displayed;
    this.clue.hidden = !giver;
    this.show.hidden = !show;
    if (giver) {
      this.clue.dataset.keeper = giver.id;
      this.clue.textContent = this.zh ? `问${giver.name}工坊线索` : `Ask ${giver.name} about the workshop`;
    }
    if (task) {
      this.show.textContent = this.zh ? `把工坊照片给${task.name}看` : `Show the workshop photo to ${task.name}`;
      this.note.textContent = this.zh
        ? ready ? `照片拍好了。回去给${task.name}看。` : `${task.name}的线索 · 石板岔路、有外梯的二层工坊、楼上的木栏杆。`
        : ready ? `The photo is ready. Bring it back to ${task.name}.` : `${task.name}'s clue: stone fork, outside stairs, upper wooden railing.`;
      this.cancel.textContent = this.zh ? '放下工坊线索' : 'Put away the workshop clue';
    }
    this.reminder.hidden = !task;
  }
}
