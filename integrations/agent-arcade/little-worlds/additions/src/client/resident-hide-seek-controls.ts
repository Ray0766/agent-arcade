import type { NearbyResidentAction } from './nearby-resident-actions.ts';
import type { HideSeekStatus } from './resident-hide-seek.ts';
import './resident-hide-seek.css';

type HideSeekFrame = {
  invitation:{id:string;name:string}|null;
  round:HideSeekStatus|null;
  canFind:boolean;
};

type HideSeekActions = {
  invite(id:string):void;
  find():void;
  reveal():void;
  cancel():void;
};

const endings = {
  found:['找到了！','You found them!'],
  revealed:['已揭晓，可用向导按名找到这位居民。','Revealed. You can find this resident by name in the guide.'],
  cancelled:['已结束捉迷藏。','Hide-and-seek ended.'],
  working:['居民开始工作，本轮结束。','The resident started working. This round has ended.'],
  unavailable:['这位居民暂时不能继续，本轮结束。','The resident is unavailable. This round has ended.'],
  'no-safe-approach':['附近没有合适的藏点或安全走法，本轮结束。','There is no safe hiding spot or route. This round has ended.'],
  'timed-out':['这轮时间到了。','Time is up.'],
} as const;

export class ResidentHideSeekControls {
  private invitation:HideSeekFrame['invitation']=null;
  get nearbyAction(): NearbyResidentAction | null {
    return this.invitation && {...this.invitation, button:this.invite};
  }
  private readonly root=document.createElement('section');
  private readonly status=document.createElement('p');
  private readonly buttons=document.createElement('div');
  private readonly invite=document.createElement('button');
  private readonly find=document.createElement('button');
  private readonly reveal=document.createElement('button');
  private readonly cancel=document.createElement('button');
  private previousRound:HideSeekStatus|null=null;
  private resultUntil=0;

  constructor(host:HTMLElement,actions:HideSeekActions){
    this.root.id='resident-hide-seek';
    this.root.hidden=true;
    this.status.setAttribute('role','status');
    this.invite.id='resident-hide-seek-invite';
    this.find.id='resident-hide-seek-find';
    this.reveal.id='resident-hide-seek-reveal';
    this.cancel.id='resident-hide-seek-cancel';
    for(const button of [this.invite,this.find,this.reveal,this.cancel])button.type='button';
    this.invite.className=this.find.className='primary';
    this.reveal.className=this.cancel.className='quiet';
    this.invite.onclick=()=>{if(this.invitation)actions.invite(this.invitation.id);};
    this.find.onclick=actions.find;
    this.reveal.onclick=actions.reveal;
    this.cancel.onclick=actions.cancel;
    this.buttons.append(this.find,this.reveal,this.cancel);
    this.root.append(this.status,this.buttons);
    host.append(this.root);
  }

  update(frame:HideSeekFrame|null,now=performance.now()){
    const round=frame?.round??null;
    const active=!!round&&round.phase!=='ended';
    const invitation=!active?frame?.invitation:null;
    const chinese=document.documentElement.lang.startsWith('zh');
    this.invitation=invitation??null;
    if(round!==this.previousRound&&round?.phase==='ended')this.resultUntil=now+4800;
    this.previousRound=round;
    const result=round?.phase==='ended'&&now<this.resultUntil;
    this.root.hidden=!active&&!result;
    this.invite.hidden=!invitation;
    this.find.hidden=!frame?.canFind||round?.phase!=='seeking';
    this.reveal.hidden=round?.phase!=='seeking';
    this.cancel.hidden=!active;
    let text='';
    if(active){
      text=round.phase==='hiding'?(chinese?'等我藏好，你再来找。':'Wait here until I’m hidden.')
        :round.clue==='dock'?(chinese?'线索：朝码头那一侧走，绕过挡住视线的东西。':'Clue: Head toward the dock and look around the cover.')
        :(chinese?'线索：离码头远一点，绕到遮挡物另一侧看看。':'Clue: Head away from the dock and look on the other side of the cover.');
    }else if(result){text=endings[round.result][chinese?0:1];}
    this.status.hidden=!text;
    this.label(this.status,text);
    this.label(this.invite,chinese?'捉迷藏':'Hide-and-seek');
    this.label(this.find,chinese?'找到你了':'Found you');
    this.label(this.reveal,chinese?'揭晓':'Reveal');
    this.label(this.cancel,chinese?'结束捉迷藏':'End hide-and-seek');
  }

  private label(node:HTMLElement,text:string){if(node.textContent!==text)node.textContent=text;}
}
