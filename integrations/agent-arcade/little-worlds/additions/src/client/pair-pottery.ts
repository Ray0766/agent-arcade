import * as T from 'three';
import { disposeObject3D } from '../assets/claude-geometry/core/dispose.ts';
import type { PairCommand, PairView } from '../shared/courtyard-pair.ts';
import { HOME_POTTERY_GLAZES, type HomePottery } from '../shared/home.ts';
import type { PotteryChoice } from '../shared/pair-pottery.ts';
import { buildHomePottery } from './home-furniture-models.ts';
import { sourceText } from './i18n.ts';
import './pair-pottery.css';

type Site = { version: string; peer: string };
type Choose = (workId: string, intent: PotteryChoice) => Promise<boolean>;
function isArrivalTip(notice: HTMLElement) {
  const message=sourceText(notice);
  return message==='Follow the village guide to meet Mica. You can skip it at any time.'||
    message==='You are on your friend’s planet. Open the guide to find the public courtyard or residents.'||
    (message.startsWith('You landed on “')&&message.endsWith('Open the guide to find the public courtyard or residents.'));
}

function makeRole(role: PairView['role']) {
  const root = document.createElement('section');
  root.className = 'pair-pottery-role';
  root.dataset.role = role;
  const title = document.createElement('h3'), value = document.createElement('p'), status = document.createElement('small');
  value.className = 'pair-pottery-value';
  status.className = 'pair-pottery-role-status';
  const inputs = document.createElement('div');
  inputs.className = 'pair-pottery-inputs';
  root.append(title, value, status, inputs);
  return { root, title, value, status, inputs };
}

export class PairPotteryWheel {
  private readonly panel = document.createElement('section');
  private readonly invite = document.createElement('button');
  private readonly heading = document.createElement('h2');
  private readonly layout = document.createElement('div');
  private readonly roles = { owner: makeRole('owner'), guest: makeRole('guest') };
  private readonly controls = document.createElement('div');
  private readonly caption = document.createElement('figcaption');
  private readonly status = document.createElement('p');
  private readonly canvas = document.createElement('canvas');
  private renderUnavailable = false;
  private renderer?: T.WebGLRenderer;
  private scene = new T.Scene();
  private camera = new T.OrthographicCamera(-.26,.26,.22,-.22,.01,5);
  private model?: T.Object3D;
  private readonly turntable = new T.Group();
  private shape = '';
  private key = '';
  private shown?: PairView;
  private site?: Site;
  private pending?: string;
  private failure?: string;
  private returnFocus?: HTMLElement;
  private readonly notice = document.getElementById('notice');
  private lastDraw = 0;
  private readonly renderSize = new T.Vector2();
  constructor(host: HTMLElement, private readonly send: (cmd: PairCommand) => void,
      invite: (peer: string, version: string) => void, private readonly choose?: Choose) {
    this.panel.id='pair-pottery-wheel';
    this.panel.tabIndex=-1;
    this.heading.id='pair-pottery-title';
    this.panel.setAttribute('aria-labelledby',this.heading.id);
    this.panel.dataset.i18nVerbatim='';
    this.panel.hidden=this.invite.hidden=true;
    this.invite.type='button';
    this.invite.id='invite-pair-pottery';
    this.invite.onclick=()=>{if(this.site){this.returnFocus=this.invite;invite(this.site.peer,this.site.version);}};
    host.append(this.invite);
    this.status.setAttribute('role','status');
    this.canvas.setAttribute('role','img');
    this.controls.className='pair-pottery-tools';
    const stage=document.createElement('figure'),footer=document.createElement('div');
    stage.className='pair-pottery-stage';
    footer.className='pair-pottery-footer';
    stage.append(this.canvas,this.caption);
    this.layout.className='pair-pottery-layout';
    this.layout.append(this.roles.owner.root,stage,this.roles.guest.root);
    footer.append(this.status,this.controls);
    this.panel.append(this.heading,this.layout,footer);
    document.body.append(this.panel);
    const sunlight=new T.DirectionalLight('#fff0d7',2);
    sunlight.position.set(1,1.8,1.4);
    const plate=new T.Mesh(new T.CylinderGeometry(.162,.15,.022,32),
      new T.MeshStandardMaterial({color:'#876d59',roughness:.9}));
    plate.position.y=-.013;
    const notch=new T.Mesh(new T.BoxGeometry(.028,.002,.005),
      new T.MeshStandardMaterial({color:'#d9c6a7',roughness:1}));
    notch.position.set(.145,-.001,0);
    this.turntable.add(plate,notch);this.scene.add(this.turntable);
    this.scene.add(new T.HemisphereLight('#fff5e8','#697d75',2),sunlight);
    this.camera.position.set(.35,.4,.62);this.camera.lookAt(0,.16,0);
  }

  get editingFocus() {
    const focused=document.activeElement;
    return focused instanceof HTMLInputElement && this.panel.contains(focused) ? focused : undefined;
  }

  frame(site:Site|undefined, view:PairView|undefined, now:number) {
    const zh=document.documentElement.lang.startsWith('zh');
    const tr=(cn:string,en:string)=>zh?cn:en;
    if(this.site?.version!==site?.version){
      if(site)this.invite.dataset.sampleVersion=site.version;
      else delete this.invite.dataset.sampleVersion;
    }
    this.site=site;
    this.invite.hidden=!site||!!view;
    const invitation=tr('邀好友合捏陶罐','Shape a pair of pots');
    if(this.invite.textContent!==invitation)this.invite.textContent=invitation;
    const s=view?.site.kind==='pottery'?view:undefined;
    if(this.shown?.id!==s?.id){
      this.pending=undefined;this.failure=undefined;
      const focused=document.activeElement;
      if(s&&focused instanceof HTMLElement&&focused!==document.body&&!this.panel.contains(focused))this.returnFocus=focused;
    }
    this.shown=s;
    const finished=s?.phase==='done'&&s.finished?.includes(s.role);
    this.panel.hidden=!s||!!finished;
    const active=!!s&&!finished&&s.phase!=='invited'&&!!s.pottery;
    this.focusWheel(active);
    if(!s||finished){
      if(this.model){disposeObject3D(this.model);this.model=undefined;}
      this.shape='';this.key='';return;
    }
    this.layout.hidden=!active;
    this.canvas.hidden=!active||this.renderUnavailable;
    if(active&&!this.renderUnavailable)this.draw(s.pottery!,now,zh);
    const key=JSON.stringify([s,this.pending,this.failure,zh]);
    if(key===this.key)return;
    this.key=key;
    if(active){
      const pot=s.pottery!;
      const glaze={original:tr('原釉','Original'),celadon:tr('青瓷','Celadon'),terracotta:tr('陶土红','Terracotta')}[pot.glaze];
      this.caption.textContent=glaze;
      this.caption.dataset.glaze=pot.glaze;
      for(const role of ['owner','guest'] as const){
        const item=this.roles[role],mine=s.role===role;
        item.root.toggleAttribute('data-mine',mine);
        item.title.textContent=(role==='owner'?tr('房主','Host'):tr('访客','Visitor'))+(mine?tr(' · 你',' · You'):'');
        item.value.textContent=(role==='owner'?tr('罐腹 ','Belly '):tr('罐口 ','Rim '))+
          Math.round((role==='owner'?pot.belly:pot.mouth)*100)+'%';
        const confirmed=s.phase==='done'||s.confirmed.includes(role);
        item.status.textContent=confirmed?tr('已确认','Confirmed'):tr('待确认','Awaiting confirmation');
        item.status.toggleAttribute('data-confirmed',confirmed);
      }
    }
    const focused=document.activeElement instanceof HTMLElement&&this.panel.contains(document.activeElement)?document.activeElement.dataset.clay:undefined;
    this.controls.replaceChildren();
    this.roles.owner.inputs.replaceChildren();this.roles.guest.inputs.replaceChildren();
    const button=(id:string,label:string,fn:()=>void,parent=this.controls)=>{
      const el=document.createElement('button');el.type='button';el.textContent=label;
      el.dataset.clay=id;el.onclick=fn;parent.append(el);return el;
    };
    const base={id:s.id,revision:s.revision};
    const cancel=()=>this.send({...base,action:'cancel'});
    this.heading.textContent=tr('合捏一对陶罐','A pair of courtyard pots');
    if(s.phase==='invited'){
      const host=s.role==='owner';
      this.status.textContent=host?tr('好友邀你一起捏陶，你来收放罐腹。','Your friend invites you to shape the belly.'):tr('等房主到轮盘前。','Waiting for the host.');
      if(host)button('accept',tr('接受邀请','Accept invitation'),()=>this.send({...base,action:'accept'}));
      button('cancel',host?tr('婉拒','Decline'):tr('取消邀请','Cancel invitation'),cancel);
    }else if(s.phase==='active'&&s.pottery){
      const field=s.role==='owner'?'belly':'mouth';
      const label=document.createElement('label');
      label.textContent=field==='belly'?tr('罐腹宽度','Belly width'):tr('罐口宽度','Mouth width');
      const controls=this.roles[s.role].inputs;
      const input=document.createElement('input');input.type='range';input.min='0';input.max='1';input.step='.01';
      input.value=String(s.pottery[field]);input.dataset.clay=field;
      input.setAttribute('aria-valuetext',Math.round(s.pottery[field]*100)+'%');
      input.onchange=()=>this.send({...base,action:'shape',edit:{field,value:input.valueAsNumber}});
      label.append(input);controls.append(label);
      if(s.role==='guest'){
        const glazes={original:tr('原釉','Original'),celadon:tr('青瓷','Celadon'),terracotta:tr('陶土红','Terracotta')};
        for(const glaze of HOME_POTTERY_GLAZES){
          const b=button(glaze,glazes[glaze],()=>this.send({...base,action:'shape',edit:{field:'glaze',value:glaze}}),controls);
          b.setAttribute('aria-pressed',String(s.pottery.glaze===glaze));
        }
      }
      const confirmed=s.confirmed.includes(s.role);
      this.status.textContent=confirmed?tr('你已确认，等好友定稿。','Confirmed. Waiting for your friend.'):
        s.confirmed.length?tr('好友已确认这件坯。','Your friend confirmed this shape.'):
        field==='belly'?tr('你调罐腹，好友调口和釉。','Shape the belly. Your friend shapes the rim and glaze.'):
        tr('你调口和釉，好友调罐腹。','Shape the rim and glaze. Your friend shapes the belly.');
      button('confirm',tr('确认这版','Confirm this shape'),()=>this.send({...base,action:'confirm'})).disabled=confirmed;
      button('cancel',tr('取消合捏','Cancel'),cancel);
    }else{
      this.status.textContent=this.failure===s.id?tr('还没有完成选择，可以重试。','Your choice was not saved. Try again.'):tr('两只同款陶罐已定稿。','Your matching pair is finished.');
      if(this.choose){
        const decide=async(intent:PotteryChoice)=>{
          if(this.pending===s.id||this.shown?.id!==s.id)return;
          this.pending=s.id;
          try{
            if(await this.choose!(s.id,intent)){
              if(this.shown?.id===s.id)this.send({...base,action:'finishPottery'});
            }else if(this.shown?.id===s.id)this.failure=s.id;
          }catch{if(this.shown?.id===s.id)this.failure=s.id;}
          finally{if(this.pending===s.id)this.pending=undefined;}
        };
        button('keep',tr('替我留一只','Keep one for me'),()=>void decide('keep')).disabled=!!this.pending;
        button('skip',tr('只参与，不留','Participate only'),()=>void decide('skip')).disabled=!!this.pending;
      }else button('finish',tr('收起轮盘','Close wheel'),()=>this.send({...base,action:'finishPottery'}));
    }
    if(focused){
      const retained=this.panel.querySelector<HTMLElement>('[data-clay="'+focused+'"]:not([disabled])');
      (retained??this.panel).focus({preventScroll:true});
    }
  }

  private focusWheel(active:boolean){
    const wasActive=this.panel.hasAttribute('data-focused');
    if(this.notice&&(active||wasActive)){
      this.notice.toggleAttribute('data-pottery-hide-tip',active&&isArrivalTip(this.notice));
    }
    if(active===wasActive)return;
    this.panel.toggleAttribute('data-focused',active);
    if(active){
      if(document.pointerLockElement)document.exitPointerLock();
      this.panel.focus({preventScroll:true});
    }else{
      if(document.activeElement===document.body||this.panel.contains(document.activeElement)){
        const previous=this.returnFocus;
        const target=previous?.isConnected&&previous.getClientRects().length?previous:document.querySelector<HTMLElement>('#world canvas');
        target?.focus({preventScroll:true});
      }
      this.returnFocus=undefined;
    }
  }

  private draw(pottery:HomePottery,now:number,zh:boolean){
    const shape=JSON.stringify(pottery);
    if(shape!==this.shape){
      if(this.model)disposeObject3D(this.model);
      this.model=buildHomePottery(pottery);this.scene.add(this.model);this.shape=shape;
      this.lastDraw=-Infinity;
      this.canvas.setAttribute('aria-label',zh?'两人合捏的陶坯':'Your shared clay pot');
    }
    if(!this.model||now-this.lastDraw<80)return;
    this.lastDraw=now;
    if(!this.renderer){
      try{this.renderer=new T.WebGLRenderer({canvas:this.canvas,alpha:true,antialias:true});}
      catch{this.renderUnavailable=true;this.canvas.hidden=true;return;}
      this.renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
    }
    const w=this.canvas.clientWidth,h=this.canvas.clientHeight;
    if(w<1||h<1)return;
    const size=this.renderer.getSize(this.renderSize);
    if(size.x!==w||size.y!==h)this.renderer.setSize(w,h,false);
    this.camera.left=-.22*w/h;this.camera.right=-this.camera.left;this.camera.updateProjectionMatrix();
    const angle=matchMedia('(prefers-reduced-motion: reduce)').matches?0:(Date.now()%10000)*Math.PI/5000;
    this.model.rotation.y=this.turntable.rotation.y=angle;
    this.renderer.render(this.scene,this.camera);
  }
}
