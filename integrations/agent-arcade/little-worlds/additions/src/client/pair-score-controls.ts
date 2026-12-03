import './pair-score.css';
import type {ScorePrint} from './score-print.ts';
import type {PairCommand,PairView} from '../shared/courtyard-pair.ts';
import {scoreNotes} from '../shared/pair-score.ts';
import type {CourtyardRadioAudio} from './ambient-music.ts';
import {createCourtyardSixNoteControls} from './six-note-score.ts';
type Site={peer:string;radio:{id:string;version:number}};
const tr=(zh:string,en:string)=>document.documentElement.lang.startsWith('zh')?zh:en;

export class PairScoreControls{
  private invite=document.createElement('button');
  private panel=document.createElement('section');
  private heading=document.createElement('strong');
  private actions=document.createElement('div');
  private surface:ReturnType<typeof createCourtyardSixNoteControls>;
  private site?:Site;
  private view?:PairView;
  private key='';
  private replacing?:string;
  private decided?:'keep'|'skip';
  private busy=false;
  private error=false;
  constructor(host:HTMLElement,audio:CourtyardRadioAudio,private send:(cmd:PairCommand)=>void,invite:(peer:string,radio:Site['radio'])=>void,
    private readonly print:Pick<ScorePrint,'available'|'open'>){
    this.invite.id='invite-pair-score';this.invite.hidden=true;
    this.invite.onclick=()=>{if(this.site)invite(this.site.peer,this.site.radio);};
    host.append(this.invite);
    this.panel.id='pair-score';this.panel.hidden=true;this.panel.dataset.i18nVerbatim='';
    this.panel.append(this.heading);
    this.surface=createCourtyardSixNoteControls(this.panel,audio,edit=>{
      const s=this.view;
      if(s?.phase==='active'&&s.role===edit.part)this.send({action:'note',edit,id:s.id,revision:s.revision});
    });
    this.panel.append(this.actions);document.body.append(this.panel);
  }
  private async choose(s:PairView,intent:'keep'|'skip'){
    if(this.busy)return;
    this.busy=true;this.error=false;
    const post=async(body:object)=>{
      const r=await fetch('/api/pair-score-choice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workId:s.id,...body})});
      if(!r.ok)throw Error('Score choice unavailable');
      return r.json();
    };
    try{
      let expected=this.replacing??null;
      if(intent==='keep'&&!expected){
        const old=await post({});
        if(this.view?.id!==s.id)return;
        if(old&&old.workId!==s.id){this.replacing=old.workId;return;}
        expected=old?.workId??null;
      }
      if(this.view?.id!==s.id)return;
      await post({intent,expectedWorkId:expected});
      if(this.view?.id===s.id){
        if(this.print.available(s.id))this.decided=intent;
        else this.finish(s);
      }
    }catch{if(this.view?.id===s.id){this.error=true;this.replacing=undefined;}}
    finally{if(this.view?.id===s.id)this.busy=false;}
  }
  private finish(view:PairView){
    this.send({action:'finishScore',id:view.id,revision:view.revision});
  }
  frame(site:Site|undefined,view:PairView|undefined){
    this.site=site;this.invite.hidden=!site||!!view;
    const invite=tr('邀房主合写小曲','Compose a tune together');
    if(this.invite.textContent!==invite)this.invite.textContent=invite;
    const s=view?.site.kind==='score'?view:undefined;
    if(s?.id!==this.view?.id){this.replacing=this.decided=undefined;this.error=this.busy=false;}
    this.view=s;
    const visible=!!s&&!s.finished?.includes(s.role);
    this.panel.hidden=!visible;
    this.surface.frame(visible&&s.score&&s.phase!=='invited'?{parts:s.score,mine:s.role,editable:s.phase==='active',finalized:s.phase==='done'}:null);
    const printable=!!s&&this.print.available(s.id);
    const key=JSON.stringify([s,this.replacing,this.busy,this.error,this.decided,printable,document.documentElement.lang]);
    if(key===this.key)return;
    this.key=key;this.actions.replaceChildren();
    if(!s||!visible)return;
    const button=(id:string,label:string,action:()=>void)=>{
      const b=document.createElement('button');b.type='button';b.dataset.scoreAction=id;b.textContent=label;
      b.onclick=action;b.disabled=this.busy;this.actions.append(b);
    };
    const cmd=(action:'accept'|'cancel'|'confirm')=>this.send({action,id:s.id,revision:s.revision});
    this.heading.textContent=tr('合写一段小曲','Write a tune together');
    if(s.phase==='invited'){
      this.heading.textContent=s.role==='owner'?tr('好友邀你合写一段小曲','Your visitor invites you to compose'):tr('已邀请房主，等待答复','Waiting for the host');
      if(s.role==='owner')button('accept',tr('一起写','Accept'),()=>cmd('accept'));
    }else if(s.phase==='active'){
      if(s.score&&scoreNotes(s.score)){
        if(!s.confirmed.includes(s.role))button('confirm',tr('确认这六音','Confirm six notes'),()=>cmd('confirm'));
        else this.heading.textContent=tr('你已确认，等候对方','Confirmed · waiting for your partner');
      }
    }else{
      if(this.decided){
        this.heading.textContent=this.decided==='keep'?tr('已留在书房','Kept in your study'):tr('已跳过留谱','Skipped saving');
        button('finish',tr('完成合写','Finish'),()=>this.finish(s));
      }else if(this.replacing){
        this.heading.textContent=tr('用这首小曲替换书房现有的谱？','Replace the score in your study?');
        button('replace',tr('确认替换','Replace'),()=>void this.choose(s,'keep'));
        button('back',tr('暂不替换','Go back'),()=>{this.replacing=undefined;});
      }else{
        this.heading.textContent=this.error?tr('未能保存，请重试','Could not save · retry'):tr('双方已定稿','Both composers confirmed');
        button('keep',tr('留谱到我的书房','Keep in my study'),()=>void this.choose(s,'keep'));
        button('skip',tr('跳过留谱','Skip'),()=>void this.choose(s,'skip'));
      }
      if(printable&&!this.replacing)button('print',tr('查看定稿谱图','Preview final score'),()=>void this.print.open(s.id));
    }
    if(s.phase!=='done')button('cancel',s.phase==='invited'&&s.role==='owner'?tr('婉拒','Decline'):tr('取消合写','Cancel'),()=>cmd('cancel'));
  }
}
