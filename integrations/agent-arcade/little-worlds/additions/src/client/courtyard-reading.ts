import dockImage from '../assets/home-journal-dock.webp';
import benchImage from '../assets/courtyard-inspiration.webp';
import type { NearbyResidentAction } from './nearby-resident-actions.ts';
import type { CourtyardIllustration } from './courtyard-book-illustration.ts';
import './courtyard-reading.css';

type Resident = Pick<NearbyResidentAction, 'id' | 'name'>;
type ReadingStatus = 'reading' | 'working' | 'thinking' | 'left';
export type ReadingReplyAction = 'status'|'dock'|'fold'|'open'|'read';
export type ReadingReplyState = {state:'none'|'folded'|'ready'|'done'; planetName?:string};
export type ReadingReplyPhase = 'fold'|'letter'|'point';

const endings = {
  dock: {
    image: dockImage,
    zh: {
      title: '码头边的回信', caption: '飞船与星球木牌',
      story: '到了码头，风又掀起手里的空白信纸。我们靠着写有星球名字的木牌，把纸按平。船舱灯亮起时，信上正好写了一句：下回来访，你先念一遍这里的名字。',
    },
    en: {
      title: 'A reply at the dock', caption: 'The ship and the planet’s wooden sign',
      story: 'At the dock, the wind caught our blank letter again. We leaned against the planet’s wooden sign to smooth it out. As the cabin light came on, we finished one line: Next time you visit, say the name of this place first.',
    },
  },
  bench: {
    image: benchImage,
    zh: {
      title: '长椅留一半', caption: '花盆旁的石板和长椅',
      story: '我们在长椅边等了一会儿。有人踩过石板，声音从身后慢慢远去。摆在椅脚的花盆已经落进阴凉，我们挪到一头，把还有太阳的半边留给下一位来客。',
    },
    en: {
      title: 'Half a bench to spare', caption: 'The bench and paving beside the flowerpots',
      story: 'We waited by the bench. Someone passed, their footsteps fading along the stone path. The flowerpot by the bench leg had slipped into shade. We moved to one end and left the sunny half for the next visitor.',
    },
  },
};

export class CourtyardReading {
  private readonly openButton = document.createElement('button');
  private readonly panel = document.createElement('section');
  private readonly heading = document.createElement('h2');
  private readonly closeButton = document.createElement('button');
  private readonly choices = document.createElement('div');
  private readonly introduction = document.createElement('p');
  private readonly story = document.createElement('article');
  private readonly title = document.createElement('h3');
  private readonly image = document.createElement('img');
  private readonly prose = document.createElement('p');
  private offered: Resident | null = null;
  private reader: Resident | null = null;
  private page: CourtyardIllustration = 'fork';
  private readonly foldButton = document.createElement('button');
  private readonly openReply = document.createElement('button');
  private readonly readReply = document.createElement('button');
  private readonly replyNotice = document.createElement('p');
  private replyScope?:AbortController;
  private reply?:ReadingReplyState;
  private drawingReply?:ReadingReplyPhase;
  private pendingReply = false;
  private initialReply?:Promise<void>;

  constructor(private readonly actions: {
    offer: () => Resident | null;
    start: (id: string) => boolean;
    status: () => ReadingStatus;
    end: () => void;
    notice: (text: string) => void;
    focusExploration: () => void;
    reply?: (action:ReadingReplyAction,id:string,signal:AbortSignal,expectedName?:string)=>Promise<ReadingReplyState>;

  }) {
    this.openButton.id = 'courtyard-reading-start';
    this.openButton.type = this.closeButton.type = 'button';
    this.panel.id = 'courtyard-reading';
    this.panel.hidden = true;
    this.panel.dataset.i18nVerbatim = '';
    this.panel.setAttribute('aria-labelledby', 'courtyard-reading-title');
    this.heading.id = 'courtyard-reading-title';
    this.closeButton.id = 'courtyard-reading-close';
    const header = document.createElement('header');
    header.append(this.heading, this.closeButton);
    const dock = document.createElement('button'), bench = document.createElement('button');
    dock.id = 'courtyard-reading-dock';
    bench.id = 'courtyard-reading-bench';
    dock.type = bench.type = 'button';
    this.choices.className = 'courtyard-reading-choices';
    this.openReply.id = 'courtyard-reading-open-fold';
    this.foldButton.id = 'courtyard-reading-fold';
    this.readReply.id = 'courtyard-reading-read-reply';
    this.openReply.type = this.foldButton.type = this.readReply.type = 'button';
    this.replyNotice.setAttribute('role','status');
    this.choices.append(dock, bench, this.openReply);
    this.story.append(this.title, this.image, this.prose);
    this.panel.append(header, this.introduction, this.choices, this.story, this.foldButton, this.readReply, this.replyNotice);
    document.body.append(this.panel);

    this.openButton.onclick = () => {
      const candidate = this.actions.offer();
      if (this.reader || !candidate || candidate.id !== this.offered?.id || !this.actions.start(candidate.id)) return;
      this.reader = candidate;
      this.page = 'fork';
      const zh = this.zh;
      this.heading.textContent = zh ? '和' + candidate.name + '共读' : 'Reading with ' + candidate.name;
      this.closeButton.textContent = zh ? '合上书' : 'Close book';
      this.introduction.textContent = zh
        ? '册子翻到一半，石板路在前面分了岔。要接着读哪一边？'
        : 'Halfway through the book, the stone path forks. Which way should the story go?';
      dock.textContent = zh ? '去码头' : 'Go to the dock';
      bench.textContent = zh ? '在长椅等一会儿' : 'Wait at the bench';
      this.story.hidden = true;
      this.introduction.hidden = this.choices.hidden = this.panel.hidden = false;
      this.replyScope = new AbortController();
      this.replyNotice.textContent = '';
      this.paintReply();
      this.initialReply=this.replyAction('status');
      dock.focus({preventScroll:true});
    };
    dock.onclick = () => this.choose('dock');
    bench.onclick = () => this.choose('bench');
    this.closeButton.onclick = () => this.close();
    this.foldButton.onclick = () => { if(!this.foldButton.hidden)void this.replyAction('fold'); };
    this.openReply.onclick = () => { if(!this.openReply.hidden)void this.replyAction('open'); };
    this.readReply.onclick = () => { if(!this.readReply.hidden)void this.replyAction('read'); };
    this.panel.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      this.close();
    });
  }

  private get zh() { return document.documentElement.lang.startsWith('zh'); }
  get active() { return this.reader !== null; }
  get illustration() { return this.page; }
  get residentId() { return this.reader?.id; }
  get replyPhase() { return this.drawingReply; }

  private paintReply() {
    this.openReply.textContent = this.zh ? '翻开折角页' : 'Open the folded page';
    this.foldButton.textContent = this.zh ? '下次我来念' : 'I’ll say it next time';
    const name=this.reply?.planetName;
    this.readReply.textContent = this.zh ? `我来念：${name??''}` : `I’ll say it: ${name??''}`;
    this.openReply.hidden = this.page !== 'fork' || this.reply?.state !== 'ready';
    this.foldButton.hidden = this.page !== 'dock' || this.reply?.state !== 'none' || !!this.drawingReply;
    this.readReply.hidden = this.drawingReply !== 'letter' || !name;
    this.foldButton.disabled = this.openReply.disabled = this.readReply.disabled = this.pendingReply;
    this.replyNotice.hidden = !this.replyNotice.textContent;
  }

  private async replyAction(action:ReadingReplyAction) {
    const scope=this.replyScope, id=this.reader?.id, before=this.page;
    if(!scope || !id || !this.actions.reply || this.pendingReply || this.actions.status() !== 'reading')return;
    const expectedName=action==='read' ? this.reply?.planetName : undefined;
    this.pendingReply=true;
    this.replyNotice.textContent='';
    this.paintReply();
    try {
      const result=await this.actions.reply(action,id,scope.signal,expectedName);
      if(this.replyScope!==scope || this.reader?.id!==id || this.page!==before || this.actions.status()!=='reading')return;
      this.reply=result;
      if(action==='fold' && result.state==='folded'){
        this.drawingReply='fold';
        this.replyNotice.textContent=this.zh?'折角留好了。下次先看木牌上的名字，再来找我。':'The corner is folded. Next time, read the wooden sign before you come to find me.';
        this.closeButton.focus({preventScroll:true});
      } else if(action==='open' && result.state==='ready' && result.planetName){
        this.drawingReply='letter';
        this.introduction.hidden=this.choices.hidden=true;
        this.replyNotice.textContent=this.zh?'这一页还在等你把木牌上的名字念完。':'This page is still waiting for you to say the name on the sign.';
      } else if(action==='read' && result.state==='done'){
        this.drawingReply='point';
        this.replyNotice.textContent=this.zh?`「${result.planetName??expectedName}」。这一回，信总算写完了。`:`“${result.planetName??expectedName}.” This time, the letter is finished.`;
        this.closeButton.focus({preventScroll:true});
      }
    } catch {
      if(this.replyScope===scope && this.actions.status()==='reading' && action!=='status' && action!=='dock'){
        this.replyNotice.textContent=this.zh?'没能确认这一步。请再核对木牌上的名字，或稍后重试。':'That step was not confirmed. Check the name on the sign or try again.';
      }
    } finally {
      if(this.replyScope===scope){
        this.pendingReply=false;
        this.paintReply();
        if(action==='open' && this.drawingReply==='letter' && !this.readReply.hidden)
          this.readReply.focus({preventScroll:true});
      }
    }
  }

  private choose(key: keyof typeof endings) {
    if (!this.reader || !this.story.hidden || this.actions.status() !== 'reading') return;
    // Choices remain independently available while the optional status fetch is in flight.
    this.reply=undefined;
    this.replyNotice.textContent='';
    this.page = key;
    const ending = endings[key];
    const copy = this.zh ? ending.zh : ending.en;
    this.title.textContent = copy.title;
    this.image.src = ending.image;
    this.image.alt = copy.caption;
    this.prose.textContent = copy.story;
    this.introduction.hidden = this.choices.hidden = true;
    this.story.hidden = false;
    this.paintReply();
    const scope=this.replyScope;
    if(key==='dock')void this.initialReply?.then(()=>{
      if(this.replyScope===scope && this.page==='dock')return this.replyAction('dock');
    });
    this.closeButton.focus({preventScroll:true});
  }

  private close() {
    const restoreFocus = this.panel.contains(document.activeElement);
    this.replyScope?.abort();
    this.replyScope=undefined;
    this.initialReply=undefined;
    this.reply=undefined;
    this.pendingReply=false;
    this.drawingReply=undefined;
    this.reader = null;
    this.panel.hidden = true;
    this.actions.end();
    if (restoreFocus) this.actions.focusExploration();
  }

  check() {
    if (!this.reader) return;
    const status = this.actions.status();
    if (status === 'reading') return;
    const { name } = this.reader;
    this.close();
    if (status === 'thinking') this.actions.notice(this.zh
      ? name + '正在思考，先读到这里。稍后可以再约。' : name + ' is thinking. You can ask to read together again later.');
    if (status === 'working') this.actions.notice(this.zh
      ? name + '要先忙工作，今天读到这里。' : name + ' has work to do. You stop here for now.');
  }

  action(): NearbyResidentAction | null {
    this.offered = this.reader ? null : this.actions.offer();
    if (!this.offered) return null;
    const text = this.zh ? '一起读一页' : 'Read a page together';
    if (this.openButton.textContent !== text) this.openButton.textContent = text;
    return { ...this.offered, button: this.openButton };
  }
}
