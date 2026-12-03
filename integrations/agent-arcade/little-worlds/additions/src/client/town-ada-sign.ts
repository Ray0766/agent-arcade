import {TOWN_POST_ADA} from '../shared/town-post.ts';

const endpoint = '/api/town-post/shop-sign';
type Progress = {deliveredVersion:number|null; mounted:boolean};
type Site = {residentId:string; visitEpoch:number};
type SignPhase = 'preview' | 'raising' | 'mounted';
const text = (zh:string,en:string) => document.documentElement.lang.startsWith('zh') ? zh : en;

export class TownAdaSign {
  private readonly start = this.button('ada-help-shop-sign');
  private readonly confirm = this.button('ada-mount-shop-sign');
  private readonly cancel = this.button('ada-cancel-shop-sign');
  private readonly hint = document.createElement('span');
  private scope?: AbortController;
  private epoch:number|null = null;
  private progress?: Progress;
  private reading = false;
  private writing = false;
  private inConversation = false;
  private needsRevisit = false;
  private previewVersion?: number;
  private raiseUntil = 0;
  private nextRead = 0;

  constructor(private readonly host:HTMLElement,private readonly actions:{
    nearby(id:string):Site|null;
    flush():Promise<void>;
    report(message:string):void;
    now():number;
  }) {
    this.start.className = this.confirm.className = 'primary';
    this.cancel.className = 'ada-sign-cancel';
    this.hint.hidden = true;
    this.hint.setAttribute('role','status');
    host.append(this.start,this.hint,this.confirm,this.cancel);
    this.start.onclick = () => {
      if (this.start.hidden || !this.contact() || this.progress?.deliveredVersion == null) return;
      this.previewVersion = this.progress.deliveredVersion;
      this.controls();
      this.confirm.focus({preventScroll:true});
    };
    this.cancel.onclick = () => {
      if (this.cancel.hidden || this.writing) return;
      this.previewVersion = undefined;
      this.controls();
      this.start.focus({preventScroll:true});
    };
    this.confirm.onclick = () => { if (!this.confirm.hidden) void this.mount(); };
  }

  private button(id:string) {
    const button = document.createElement('button');
    button.id = id;
    button.type = 'button';
    button.hidden = true;
    return button;
  }

  setVisit(epoch:number|null) {
    if (this.epoch === epoch) return;
    this.scope?.abort();
    this.scope = epoch === null ? undefined : new AbortController();
    this.epoch = epoch;
    this.progress = undefined;
    this.reading = this.writing = this.inConversation = this.needsRevisit = false;
    this.previewVersion = undefined;
    this.raiseUntil = this.nextRead = 0;
    this.controls();
    void this.load();
  }

  justDelivered() {
    this.needsRevisit = true;
    this.controls();
  }

  frame(speakingId:string|undefined,interactive:boolean) {
    const ada = interactive && speakingId === TOWN_POST_ADA &&
      this.actions.nearby(TOWN_POST_ADA)?.visitEpoch === this.epoch;
    if (!ada) {
      if (speakingId !== TOWN_POST_ADA) this.needsRevisit = false;
      this.previewVersion = undefined;
      this.raiseUntil = 0;
    }
    if (this.raiseUntil && this.actions.now()>=this.raiseUntil) this.raiseUntil = 0;
    if (ada && !this.inConversation) void this.load();
    this.inConversation = ada;
    if (!this.progress && performance.now() >= this.nextRead) void this.load();
    this.controls();
  }

  phase(now:number,reduced:boolean):SignPhase|null {
    if (!this.scope) return null;
    if (this.progress?.mounted) return !reduced && now < this.raiseUntil ? 'raising' : 'mounted';
    return this.previewVersion !== undefined && this.contact() ? 'preview' : null;
  }

  private contact() {
    if (!this.scope || !this.inConversation || this.needsRevisit) return null;
    const site = this.actions.nearby(TOWN_POST_ADA);
    return site?.visitEpoch === this.epoch ? site : null;
  }

  private controls() {
    const offered = this.inConversation && !this.needsRevisit && this.progress?.deliveredVersion != null && !this.progress.mounted;
    const previewing = offered && this.previewVersion !== undefined;
    this.host.closest('#conversation')?.toggleAttribute('data-ada-sign-preview',previewing || this.raiseUntil>0);
    this.start.hidden = !offered || previewing;
    this.confirm.hidden = this.cancel.hidden = this.hint.hidden = !previewing;
    this.confirm.disabled = this.writing || this.reading;
    this.cancel.disabled = this.writing;
    const label = (element:HTMLElement,value:string) => {if (element.textContent !== value) element.textContent = value;};
    label(this.start,text('帮艾达挂新招牌','Help Ada hang the new sign'));
    label(this.confirm,text('升起并挂正','Lift and mount the sign'));
    label(this.cancel,text('先放下','Put it down'));
    label(this.hint,text('艾达扶住一端。准备好就把横牌升到檐下。','Ada is holding one end. Lift the sign under the awning when you’re ready.'));
  }

  private async load() {
    const scope = this.scope;
    if (!scope || this.reading || this.writing) return;
    this.reading = true;
    try {
      const response = await fetch(endpoint,{cache:'no-store',signal:AbortSignal.any([scope.signal,AbortSignal.timeout(5000)])});
      if (!response.ok) return;
      const progress:Progress = await response.json();
      if (this.scope !== scope || this.writing) return;
      this.progress = progress;
      if (progress.deliveredVersion !== this.previewVersion || progress.mounted) this.previewVersion = undefined;
    } catch { /* The next visit frame can retry a transient read. */ }
    finally {
      if (this.scope === scope) {
        this.reading = false;
        this.nextRead = performance.now()+2400;
        this.controls();
      }
    }
  }

  private async mount() {
    const scope = this.scope;
    const site = this.contact();
    const version = this.previewVersion;
    if (!scope || !site || version === undefined || this.writing || this.reading) return;
    this.writing = true;
    this.controls();
    try {
      await this.actions.flush();
      if (this.scope !== scope || this.contact()?.visitEpoch !== site.visitEpoch || this.previewVersion !== version) return;
      const response = await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({residentId:TOWN_POST_ADA,version,visitEpoch:site.visitEpoch}),
        signal:AbortSignal.any([scope.signal,AbortSignal.timeout(5000)])});
      if (!response.ok) throw new Error('Sign mount was not confirmed');
      const progress:Progress & {changed:boolean} = await response.json();
      if (this.scope !== scope) return;
      this.progress = progress;
      if (progress.mounted && this.previewVersion === version && this.contact() && progress.changed) {
        this.raiseUntil = this.actions.now()+.8;
        this.actions.report(text('艾达：挂正啦，谢谢！','Ada: It’s straight. Thank you!'));
      }
    } catch {
      if (this.scope === scope && this.contact()) this.actions.report(
        text('这次没确认挂好，请再和艾达确认。','The sign mount wasn’t confirmed. Check with Ada and try again.'));
    } finally {
      if (this.scope === scope) {
        this.writing = false;
        this.previewVersion = undefined;
        this.controls();
        void this.load();
      }
    }
  }
}
