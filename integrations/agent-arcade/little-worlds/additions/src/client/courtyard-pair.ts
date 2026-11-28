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
  private closeSession?:string;
  private pending?:{site?:PairSite;id?:string};
  private view?:PairView;
  site?:PairSite;
  ready=false;
  onCloseViewOpen?:()=>void;
  constructor(host:HTMLElement){
    this.panel.id='courtyard-pair';this.panel.dataset.i18nVerbatim='';this.panel.hidden=true;
    host.append(this.panel);
    window.addEventListener('keydown',event=>{
      if(event.key!=='Escape'||!this.closeSession)return;
      this.closePreview();
      event.preventDefault();
      event.stopImmediatePropagation();
    },{capture:true});
  }
  get closeArrangement(){
    return this.closeSession && this.closeSession===this.view?.id && this.view.phase==='active'
      ? this.view.flowers : undefined;
  }
  closePreview(){ this.closeSession=undefined; }
  send(command:PairCommand){this.command=command;this.pending={site:this.site,id:this.view?.id};}
  pulse(){
    const command=this.command;this.command=undefined;
    const valid=this.pending?.id?this.pending.id===this.view?.id:sameSite(this.pending?.site,this.site);
    return this.ready?{pairReady:true,pairSite:this.site,pairCommand:valid?command:undefined}:{};
  }
  frame(ready:boolean,site:PairSite|undefined,peer:string|undefined,mine:boolean,view:PairView|undefined,bed:Object3D|undefined){
    this.ready=ready;this.site=ready?site:undefined;
    this.view=ready?view:undefined;
    const s=this.view,flowers=s?.flowers;
    const show=s?.phase==='active'&&flowers&&sameSite(site,s.site)&&bed;
    if(!show||this.closeSession!==s?.id)this.closePreview();
    const close=!!this.closeArrangement;
    const arrangement=show?flowers.main+flowers.accent:'';
    if(this.arrangement!==arrangement||this.preview&&this.preview.parent!==bed){
      if(this.preview)disposeObject3D(this.preview);
      this.preview=undefined;this.arrangement=arrangement;
      if(show){this.preview=makeBouquet(flowers);this.preview.scale.setScalar(1.45);
        this.preview.position.set(0,1,0);bed.add(this.preview);}
    }
    if(this.preview)this.preview.visible=!close;
    this.panel.toggleAttribute('data-close-view',close);
    const invite=ready&&!s&&!mine&&site&&peer;
    this.panel.hidden=!s&&!invite;
    const zh=document.documentElement.lang.startsWith('zh'),tr=(a:string,b:string)=>zh?a:b;
    const key=JSON.stringify([s,!!invite,!!show,close,site?.id,peer,mine,zh]);
    if(key===this.key)return;this.key=key;
    const active=document.activeElement instanceof HTMLElement?document.activeElement.dataset.pairAction:undefined;
    this.panel.replaceChildren();
    if(this.panel.hidden)return;
    const button=(id:string,text:string,fn:()=>void)=>{
      const b=document.createElement('button');b.type='button';b.dataset.pairAction=id;b.textContent=text;
      b.onclick=fn;this.panel.append(b);
    };
    const line=(value:string)=>{const el=document.createElement('strong');el.textContent=value;this.panel.append(el);};
    const title=(s?.site??site)?.kind==='lamps'?tr('双灯传讯','Lamp relay'):tr('一起搭花','Arrange flowers together');
    if(!s&&invite)button('invite',title,()=>this.send({action:'invite',peerId:peer!,sequence:++this.sequence}));
    if(!s)return;
    const base={id:s.id,revision:s.revision};
    if(s.phase==='invited'){
      line(mine?tr('好友邀请你','Your guest invites you')+' · '+title:tr('等待房主答复','Waiting for the host'));
      if(mine)button('accept',tr('接受邀请','Accept invitation'),()=>this.send({...base,action:'accept'}));
    }else if(flowers){
      const name=(c:string)=>c==='gold'?tr('金色','Gold'):tr('珊瑚','Coral');
      line(tr('主花','Main')+' · '+name(flowers.main)+'　'+tr('配花','Accent')+' · '+name(flowers.accent));
      if(s.phase==='active'){
        if(show)button('peek',close?tr('收起近景','Close view'):tr('近看配色','View colours up close'),()=>{
          if(this.closeSession===s.id)this.closePreview();
          else {this.onCloseViewOpen?.();this.closeSession=s.id;}
        });
        for(const colour of ['gold','coral'] as const){
          const isCurrent=flowers[mine?'accent':'main']===colour;
          button(colour,(isCurrent?'✓ ':'')+name(colour)+(mine?tr('配花',' accent'):tr('主花',' main')),()=>this.send({...base,action:'colour',colour}));
        }
        if(s.confirmed.includes(s.role))line(tr('已确认，等待对方','Confirmed · waiting'));
        else button('confirm',tr('确认这组配色','Confirm colours'),()=>this.send({...base,action:'confirm'}));
      }
    }
    if(s.phase!=='done'||s.site.kind==='lamps')button('cancel',s.phase==='invited'&&mine?tr('婉拒','Decline'):tr('结束','Close'),()=>this.send({...base,action:'cancel'}));
    if(active)this.panel.querySelector<HTMLElement>('[data-pair-action="'+active+'"]')?.focus();
  }
}
