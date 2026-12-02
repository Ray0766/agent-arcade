import './courtyard-pair.css';
import type {PairCommand,PairSite,PairView} from '../shared/courtyard-pair.ts';
import {sameSite} from '../shared/courtyard-pair.ts';
import {makeBouquet} from './bouquet-model.ts';
import {disposeObject3D} from '../assets/claude-geometry/core/dispose.ts';
import type {Object3D,Group} from 'three';
export class CourtyardPairControls{
  private panel=document.createElement('section');
  private sequence=0;
  private key='';
  private command?:PairCommand;
  private preview?:Group;
  private arrangement='';
  private pending?:{site?:PairSite;id?:string};
  private view?:PairView;
  private meeting?:{route:string;peers:{id:string;coat:string}[]};
  private selectedVisitor='';
  setMeeting(route:string|null,peers:{id:string;coat:string}[]){this.meeting=route?{route,peers}:undefined;}
  site?:PairSite;
  ready=false;
  constructor(private readonly host:HTMLElement,private readonly guidance:HTMLElement){
    this.panel.id='courtyard-pair';this.panel.dataset.i18nVerbatim='';this.panel.hidden=true;
    host.append(this.panel);
  }
  send(command:PairCommand){this.command=command;this.pending={site:this.site,id:this.view?.id};}
  pulse(){
    const command=this.command;this.command=undefined;
    const valid=this.pending?.id?this.pending.id===this.view?.id:sameSite(this.pending?.site,this.site);
    const meetInvite=command?.action==='meet'&&this.meeting?.peers.some(p=>p.id===command.peerId);
    return {...(this.ready?{pairReady:true,pairSite:this.site}:{}),meetingRoute:this.meeting?.route,
      pairCommand:meetInvite||valid&&(this.ready||this.view?.site.kind==='meeting'&&this.meeting)?command:undefined};
  }
  frame(ready:boolean,site:PairSite|undefined,peer:string|undefined,mine:boolean,view:PairView|undefined,bed:Object3D|undefined){
    this.ready=ready;this.site=ready?site:undefined;
    this.view=ready||view?.site.kind==='meeting'&&this.meeting?view:undefined;
    const s=this.view,flowers=s?.flowers;
    const show=s?.phase==='active'&&flowers&&sameSite(site,s.site)&&bed;
    const arrangement=show?flowers.main+flowers.accent:'';
    if(this.arrangement!==arrangement||this.preview&&this.preview.parent!==bed){
      if(this.preview)disposeObject3D(this.preview);
      this.preview=undefined;this.arrangement=arrangement;
      if(show){this.preview=makeBouquet(flowers);this.preview.scale.setScalar(1.45);
        this.preview.position.set(0,1,0);bed.add(this.preview);}
    }
    const invite=ready&&!s&&!mine&&site&&peer;
    const meetingPeers=this.meeting?.peers??[];
    const meetingOnly=s?s.site.kind==='meeting':!invite&&meetingPeers.length>0;
    const parent=meetingOnly?this.guidance:this.host;
    if(this.panel.parentElement!==parent)parent.append(this.panel);
    this.panel.hidden=!s&&!invite&&!meetingPeers.length;
    const zh=document.documentElement.lang.startsWith('zh'),tr=(a:string,b:string)=>zh?a:b;
    const key=JSON.stringify([s,!!invite,site?.id,peer,mine,zh,meetingPeers]);
    if(key===this.key)return;this.key=key;
    const active=document.activeElement instanceof HTMLElement?document.activeElement.dataset.pairAction:undefined;
    this.panel.replaceChildren();
    if(this.panel.hidden)return;
    const button=(id:string,text:string,fn:()=>void)=>{
      const b=document.createElement('button');b.type='button';b.dataset.pairAction=id;b.textContent=text;
      b.onclick=fn;this.panel.append(b);
    };
    const line=(value:string)=>{const el=document.createElement('strong');el.textContent=value;this.panel.append(el);};
    const meetTitle=tr('在院落牌见面','Meet at the courtyard sign');
    const title=s?.site.kind==='meeting'?meetTitle:(s?.site??site)?.kind==='lamps'?tr('双灯传讯','Lamp relay'):tr('一起搭花','Arrange flowers together');
    if(!s&&invite)button('invite',title,()=>this.send({action:'invite',peerId:peer!,sequence:++this.sequence}));
    if(!s&&meetingPeers.length){
      const participants=meetingPeers;
      if(participants.length>1){
        const select=document.createElement('select');
        select.setAttribute('aria-label',tr('选择会合对象','Choose a participant'));
        const coats:Record<string,string>={clay:tr('赤陶','Clay'),fern:tr('蕨绿','Fern'),sky:tr('天蓝','Sky')};
        select.add(new Option(tr('选择会合对象','Choose a participant'),''));
        for(const person of participants)select.add(new Option((coats[person.coat]??person.coat)+' · '+person.id.slice(0,6),person.id));
        if(!participants.some(p=>p.id===this.selectedVisitor))this.selectedVisitor='';
        select.value=this.selectedVisitor;this.panel.append(select);
        select.onchange=()=>{this.selectedVisitor=select.value;const b=this.panel.querySelector<HTMLButtonElement>('[data-pair-action="meet"]');if(b)b.disabled=!select.value;};
      }
      button('meet',meetTitle,()=>{
        const id=participants.length===1?participants[0].id:this.selectedVisitor;
        if(id)this.send({action:'meet',peerId:id,sequence:++this.sequence});
      });
      if(participants.length>1)this.panel.querySelector<HTMLButtonElement>('[data-pair-action="meet"]')!.disabled=!this.selectedVisitor;
    }
    if(!s)return;
    const base={id:s.id,revision:s.revision};
    if(s.phase==='invited'){
      line(s.role!==s.inviter?tr('好友邀请你','Your friend invites you')+' · '+title:tr('等待对方答复','Waiting for a reply'));
      if(s.role!==s.inviter)button('accept',tr('接受邀请','Accept invitation'),()=>this.send({...base,action:'accept'}));
    }else if(s.site.kind==='meeting'){
      line(s.phase==='done'?tr('两人都到了，可以挥手回礼','Together at the sign · wave hello'):tr('相约公共院落牌','Meet at the courtyard sign'));
    }else if(flowers){
      const name=(c:string)=>c==='gold'?tr('金色','Gold'):tr('珊瑚','Coral');
      line(tr('主花','Main')+' · '+name(flowers.main)+'　'+tr('配花','Accent')+' · '+name(flowers.accent));
      if(s.phase==='active'){
        for(const colour of ['gold','coral'] as const){
          const isCurrent=flowers[mine?'accent':'main']===colour;
          button(colour,(isCurrent?'✓ ':'')+name(colour)+(mine?tr('配花',' accent'):tr('主花',' main')),()=>this.send({...base,action:'colour',colour}));
        }
        if(s.confirmed.includes(s.role))line(tr('已确认，等待对方','Confirmed · waiting'));
        else button('confirm',tr('确认这组配色','Confirm colours'),()=>this.send({...base,action:'confirm'}));
      }
    }
    if(s.phase!=='done'||s.site.kind!=='flowers')button('cancel',s.phase==='invited'&&s.inviter!==s.role?tr('婉拒','Decline'):tr('结束','Close'),()=>this.send({...base,action:'cancel'}));
    if(active)this.panel.querySelector<HTMLElement>('[data-pair-action="'+active+'"]')?.focus();
  }
}
