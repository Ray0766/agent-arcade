import './pair-score.css';
import type {PairCommand,PairView} from '../shared/courtyard-pair.ts';
import {scoreNotes} from '../shared/pair-score.ts';
import type {CourtyardRadioAudio} from './ambient-music.ts';
import {createCourtyardSixNoteControls} from './six-note-score.ts';
import {createSixNoteReunion} from './six-note-reunion.ts';
type Site={peer:string;radio:{id:string;version:number}};
type ReunionSite=Site&{workId:string};
const tr=(zh:string,en:string)=>document.documentElement.lang.startsWith('zh')?zh:en;

export class PairScoreControls{
  private invite=document.createElement('button');
  private reunionInvite=document.createElement('button');
  private panel=document.createElement('section');
  private heading=document.createElement('strong');
  private actions=document.createElement('div');
  private surface:ReturnType<typeof createCourtyardSixNoteControls>;
  private reunionSurface:ReturnType<typeof createSixNoteReunion>;
  private site?:Site;
  private reunionSite?:ReunionSite;
  private view?:PairView;
  private key='';
  private replacing?:string;
  private busy=false;
  private error=false;
  constructor(host:HTMLElement,audio:CourtyardRadioAudio,private send:(cmd:PairCommand)=>void,invite:(peer:string,radio:Site['radio'],workId?:string)=>void){
    this.invite.id='invite-pair-score';this.invite.hidden=true;
    this.invite.onclick=()=>{if(this.site)invite(this.site.peer,this.site.radio);};
    this.reunionInvite.id='invite-score-reunion';this.reunionInvite.hidden=true;
    this.reunionInvite.onclick=()=>{
      const site=this.reunionSite;
      if(site)invite(site.peer,site.radio,site.workId);
    };
    host.append(this.invite,this.reunionInvite);
    this.panel.id='pair-score';this.panel.hidden=true;this.panel.dataset.i18nVerbatim='';
    this.panel.append(this.heading);
    this.surface=createCourtyardSixNoteControls(this.panel,audio,edit=>{
      const s=this.view;
      if(s?.phase==='active'&&s.role===edit.part)this.send({action:'note',edit,id:s.id,revision:s.revision});
    });
    this.reunionSurface=createSixNoteReunion(this.panel,audio,press=>this.send({action:'replayNote',...press}));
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
      if(this.view?.id===s.id)this.send({action:'finishScore',id:s.id,revision:s.revision});
    }catch{if(this.view?.id===s.id){this.error=true;this.replacing=undefined;}}
    finally{if(this.view?.id===s.id)this.busy=false;}
  }
  frame(site:Site|undefined,view:PairView|undefined,reunionSite?:ReunionSite){
    this.site=site;this.invite.hidden=!site||!!view;
    this.reunionSite=reunionSite;
    this.reunionInvite.hidden=!reunionSite||!!view;
    const replayInvite=tr('邀原作者重奏收藏的小曲','Invite the coauthor to play my saved tune');
    if(this.reunionInvite.textContent!==replayInvite)this.reunionInvite.textContent=replayInvite;
    const invite=tr('邀房主合写小曲','Compose a tune together');
    if(this.invite.textContent!==invite)this.invite.textContent=invite;
    const s=view?.site.kind==='score'?view:undefined;
    if(s?.id!==this.view?.id){this.replacing=undefined;this.error=this.busy=false;}
    this.view=s;
    const visible=!!s&&!s.finished?.includes(s.role);
    this.panel.hidden=!visible;
    this.surface.frame(visible&&s.score&&s.phase!=='invited'?{parts:s.score,mine:s.role,editable:s.phase==='active',finalized:s.phase==='done'}:null);
    this.reunionSurface.frame(visible?s.replay??null:null);
    const key=JSON.stringify([s,this.replacing,this.busy,this.error,document.documentElement.lang]);
    if(key===this.key)return;
    this.key=key;this.actions.replaceChildren();
    if(!s||!visible)return;
    const button=(id:string,label:string,action:()=>void)=>{
      const b=document.createElement('button');b.type='button';b.dataset.scoreAction=id;b.textContent=label;
      b.onclick=action;b.disabled=this.busy;this.actions.append(b);
    };
    const cmd=(action:'accept'|'cancel'|'confirm')=>this.send({action,id:s.id,revision:s.revision});
    if(s.reunion){
      this.heading.textContent=s.phase==='invited'
        ?s.inviter===s.role?tr('等待原作者答复','Waiting for your coauthor'):tr('原作者邀你重奏同一首小曲','Your coauthor invites you to play your tune')
        : '';
      const reunionButton=(id:string,label:string,action:'accept'|'cancel')=>{
        button(id,label,()=>cmd(action));
        this.actions.lastElementChild!.id='score-reunion-'+id;
      };
      if(s.phase==='invited'&&s.inviter!==s.role){
        reunionButton('accept',tr('一起重奏','Play together'),'accept');
        reunionButton('decline',tr('婉拒','Decline'),'cancel');
      }else reunionButton('leave',s.phase==='invited'?tr('撤回邀请','Withdraw invitation'):tr('离开重奏','Leave the tune'),'cancel');
      return;
    }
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
      if(this.replacing){
        this.heading.textContent=tr('用这首小曲替换书房现有的谱？','Replace the score in your study?');
        button('replace',tr('确认替换','Replace'),()=>void this.choose(s,'keep'));
        button('back',tr('暂不替换','Go back'),()=>{this.replacing=undefined;});
      }else{
        this.heading.textContent=this.error?tr('未能保存，请重试','Could not save · retry'):tr('双方已定稿','Both composers confirmed');
        button('keep',tr('留谱到我的书房','Keep in my study'),()=>void this.choose(s,'keep'));
        button('skip',tr('跳过留谱','Skip'),()=>void this.choose(s,'skip'));
      }
    }
    if(s.phase!=='done')button('cancel',s.phase==='invited'&&s.role==='owner'?tr('婉拒','Decline'):tr('取消合写','Cancel'),()=>cmd('cancel'));
  }
}
