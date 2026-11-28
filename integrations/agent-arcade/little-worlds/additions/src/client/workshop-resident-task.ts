import { workshopPhotoCommission, type WorkshopPhotoClue } from './workshop-photo-commission.ts';
import { workshopPhotoSlot } from './home-workshop-photo.ts';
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
  private readonly preview = document.createElement('button');
  private readonly previewLabel = document.createElement('span');
  private readonly viewer = document.createElement('dialog');
  private readonly viewerTitle = document.createElement('h2');
  private readonly viewerPicture = document.createElement('img');
  private readonly viewerClose = document.createElement('button');
  private readonly caption = document.createElement('figcaption');
  private readonly reminder = document.createElement('section');
  private readonly note = document.createElement('p');
  private readonly cancel = document.createElement('button');
  private readonly keep = document.createElement('button');
  private readonly replace = document.createElement('button');
  private readonly keepOld = document.createElement('button');
  private readonly photoStatus = document.createElement('p');
  private photoRequest: AbortController | null = null;
  private replaceVersion: string | null = null;
  private displayed: { url: string; photo: Blob; until: number; task: Task } | null = null;
  private lastPaint = '';

  constructor(host: HTMLElement, cameraEntry: HTMLElement, private readonly actions: {
    visit: () => Visit | null;
    nearby: (keeper?: string) => Resident | null;
    keepsClue: (id: string) => boolean;
    thank: (id: string) => boolean;
    notice: (text: string) => void;
    focusExploration: () => void;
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
    this.preview.id = 'workshop-resident-zoom';
    this.preview.type = 'button';
    this.preview.setAttribute('aria-haspopup', 'dialog');
    this.preview.append(this.picture, this.previewLabel);
    this.thanks.append(this.preview, this.caption);
    this.viewer.id = 'workshop-photo-viewer';
    this.viewer.dataset.i18nVerbatim = '';
    this.viewerTitle.id = 'workshop-photo-viewer-title';
    this.viewer.setAttribute('aria-labelledby', this.viewerTitle.id);
    this.viewerClose.type = 'button';
    this.viewerClose.setAttribute('autofocus', '');
    const header = document.createElement('header');
    header.append(this.viewerTitle, this.viewerClose);
    const photoActions = document.createElement('div');
    photoActions.className = 'workshop-photo-actions';
    this.keep.id = 'workshop-photo-keep';
    this.replace.id = 'workshop-photo-replace';
    this.keepOld.id = 'workshop-photo-keep-old';
    for (const button of [this.keep,this.replace,this.keepOld]) button.type = 'button';
    this.replace.hidden = this.keepOld.hidden = true;
    this.photoStatus.setAttribute('role','status');
    photoActions.append(this.photoStatus,this.keep,this.replace,this.keepOld);
    this.viewer.append(header, this.viewerPicture, photoActions);
    this.keep.onclick = () => void this.retainPhoto();
    this.replace.onclick = () => void this.retainPhoto(this.replaceVersion);
    this.keepOld.onclick = () => {
      this.showReplacement(null);
      this.photoStatus.textContent = this.zh ? '已保留书房原照。' : 'The original study photo is still there.';
      this.keep.focus({preventScroll:true});
    };
    document.body.append(this.viewer);
    this.preview.onclick = () => this.openViewer();
    this.viewerClose.onclick = () => this.viewer.close();
    this.viewer.addEventListener('close', () => {
      if (this.viewer.open) return;
      this.resetPhotoControls();
      this.viewerPicture.removeAttribute('src');
      if (!this.displayed) return;
      if (performance.now() < this.displayed.until) this.preview.focus({ preventScroll: true });
      else {
        this.clearThanks();
        this.actions.focusExploration();
      }
    });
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

  private openViewer() {
    const displayed = this.displayed;
    const visit = this.actions.visit();
    if (!displayed || performance.now() >= displayed.until || displayed.task.scope !== visit?.scope ||
        displayed.task.targetId !== visit.targetId || !this.actions.keepsClue(displayed.task.residentId) ||
        document.querySelector('dialog[open]')) return;
    this.viewerTitle.textContent = this.zh ? '工坊照片' : 'Workshop photo';
    this.viewerClose.textContent = this.zh ? '关闭照片' : 'Close photo';
    this.viewerPicture.alt = this.zh ? '工坊二楼木栏杆的照片' : 'Photo of the upper wooden workshop railing';
    this.viewerPicture.src = displayed.url;
    this.resetPhotoControls();
    this.keep.textContent = this.zh ? '留在我的书房' : 'Keep in my study';
    this.replace.textContent = this.zh ? '确认替换' : 'Replace photo';
    this.keepOld.textContent = this.zh ? '取消替换' : 'Keep the original';
    this.viewer.showModal();
    this.viewerClose.focus({ preventScroll: true });
  }

  private showReplacement(version: string | null) {
    this.replaceVersion = version;
    this.replace.hidden = this.keepOld.hidden = version === null;
    this.keep.hidden = version !== null;
  }

  private resetPhotoControls() {
    this.photoRequest?.abort();
    this.photoRequest = null;
    this.showReplacement(null);
    this.keep.disabled = this.replace.disabled = this.keepOld.disabled = false;
    this.photoStatus.textContent = '';
  }

  private async retainPhoto(confirmed: string | null = null) {
    const displayed = this.displayed;
    const authorized = () => {
      const visit = this.actions.visit();
      return !!displayed && this.displayed === displayed && this.viewer.open && visit?.scope === displayed.task.scope &&
        visit.targetId === displayed.task.targetId && this.actions.keepsClue(displayed.task.residentId);
    };
    if (!displayed || this.photoRequest || !authorized()) return;
    const request = this.photoRequest = new AbortController();
    this.keep.disabled = this.replace.disabled = this.keepOld.disabled = true;
    const slot = workshopPhotoSlot(displayed.task.scope);
    this.photoStatus.textContent = this.zh ? '正在查看书房照片位…' : 'Checking your study photo…';
    try {
      let expected = confirmed;
      if (!expected) {
        const reply = await fetch(slot, {cache:'no-store',signal:request.signal});
        if (!reply.ok) throw Error('Photo slot unavailable');
        const {version} = await reply.json();
        if (this.photoRequest !== request || !authorized()) return;
        if (typeof version !== 'string' || !/^(?:empty|[a-f0-9]{64})$/.test(version)) throw Error('Invalid photo slot');
        if (version !== 'empty') {
          this.showReplacement(version);
          this.photoStatus.textContent = this.zh ? '书房已有一张照片。用眼前这张替换吗？'
            : 'Your study already has a photo. Replace it with this one?';
          return;
        }
        expected = version;
      }
      if (!expected || !authorized()) return;
      this.photoStatus.textContent = this.zh ? '正在留存…' : 'Keeping the photo…';
      const reply = await fetch(slot, {method:'POST', headers:{'Content-Type':'image/png','X-Workshop-Photo-Version':expected},
        body:displayed.photo,signal:request.signal});
      if (this.photoRequest !== request || !authorized()) return;
      if (reply.status === 409) {
        this.showReplacement(null);
        this.photoStatus.textContent = this.zh ? '书房的照片刚有变化。请重新确认。' : 'Your study photo changed. Please check again.';
        return;
      }
      if (!reply.ok) throw Error('Photo was not saved');
      this.showReplacement(null);
      this.keep.hidden = true;
      this.photoStatus.textContent = this.zh ? '已留在你的书房。回家后可打开「我的工坊照片」。'
        : 'Kept in your study. Look for My workshop photo when you get home.';
      this.viewerClose.focus({preventScroll:true});
    } catch {
      if (this.photoRequest === request && authorized())
        this.photoStatus.textContent = this.zh ? '暂时留不下这张照片，可以重试。' : 'Could not keep the photo. You can try again.';
    } finally {
      if (this.photoRequest === request) {
        this.photoRequest = null;
        this.keep.disabled = this.replace.disabled = this.keepOld.disabled = false;
        if (this.replaceVersion) this.keepOld.focus({preventScroll:true});
      }
    }
  }

  private clearThanks() {
    if (!this.displayed) return;
    const { url } = this.displayed;
    const restoreFocus = this.viewer.open || document.activeElement === this.preview;
    this.displayed = null;
    this.resetPhotoControls();
    this.thanks.hidden = true;
    if (this.viewer.open) this.viewer.close();
    this.viewerPicture.removeAttribute('src');
    this.picture.removeAttribute('src');
    this.caption.textContent = '';
    URL.revokeObjectURL(url);
    if (restoreFocus) this.actions.focusExploration();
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
    this.displayed = { url, photo, until: performance.now() + 5500, task };
    this.picture.src = url;
    this.picture.alt = '';
    this.previewLabel.textContent = this.zh ? '查看大图' : 'View full photo';
    this.preview.setAttribute('aria-label', this.zh ? '查看工坊照片大图' : 'View the full workshop photo');
    this.caption.textContent = this.zh ? `${task.name}：拍到木栏杆啦，谢谢你带回来给我看！`
      : `${task.name}: You caught the wooden railing! Thanks for bringing the photo back to me.`;
  }

  frame(scope: string | null, activeTarget: string | null, exploring: boolean) {
    if (this.completedVisit !== scope) this.completedVisit = null;
    if (this.displayed && (this.displayed.task.scope !== scope || this.displayed.task.targetId !== activeTarget ||
        !this.actions.keepsClue(this.displayed.task.residentId) ||
        (!this.viewer.open && (!exploring || performance.now() >= this.displayed.until)))) {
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
