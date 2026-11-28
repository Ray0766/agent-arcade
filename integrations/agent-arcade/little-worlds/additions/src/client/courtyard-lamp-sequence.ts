import * as T from 'three';
import { lampWithinReach, puzzleLamps, sequenceValid, type LampLetter, type LampPuzzle, type LampRef, type LampSequence } from '../shared/courtyard-lamp-sequence.ts';
import { COURTYARD_LAMP_REACH, isPlacedCourtyardLamp, objectHeight, type PlanetView } from '../shared/planets.ts';
import type { GroundPose, GroundWorld } from '../shared/physics/world.ts';
import { distance, type Vec3 } from '../shared/world.ts';
import './courtyard-lamp-sequence.css';
import type {PreparationPair} from './courtyard-lamp-preparation.ts';

interface Site {
  planet: PlanetView;
  world: GroundWorld;
  pose: GroundPose;
  landmark: Vec3;
  epoch: number;
  mine: boolean;
  interactive: boolean;
}
const letters=['A','B'] as const;
const initial:LampSequence=['A','B','A'];
const labels={
  zh:{title:'庭院灯序',mark:'把这盏记为',publish:'发布灯序',remove:'撤下灯序',choose:'走近两盏灯，分别标为 A、B，再回木牌发布。',
    start:'查看并开始灯序',stop:'结束本轮',retry:'灯或路线已变动，请重新选灯。', saved:'灯序已发布。',
    next:(step:string)=>'下一站 '+step, check:(step:string)=>'确认 '+step+' 灯',
    wrong:(actual:string,next:string)=>'这里是 '+actual+' 灯。请走到 '+next+' 灯再确认。', done:'灯序走完了。',again:'再走一次'},
  en:{title:'Courtyard lamp sequence',mark:'Mark this lamp as ',publish:'Publish sequence',remove:'Remove sequence',choose:'Mark two lamps A and B, then publish at the sign.',
    start:'Read and start sequence',stop:'End round',retry:'The lamps or paths changed. Choose lamps again.',saved:'Sequence published.',
    next:(step:string)=>'Next lamp '+step,check:(step:string)=>'Confirm lamp '+step,
    wrong:(actual:string,next:string)=>'This is lamp '+actual+'. Walk to lamp '+next+' and try again.',done:'Sequence complete.',again:'Walk again'},
};
const label=()=>document.documentElement.lang.startsWith('zh')?labels.zh:labels.en;

function badge(letter:LampLetter){
  const canvas=document.createElement('canvas'); canvas.width=canvas.height=96;
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle=letter==='A'?'#285748':'#7b4731';
  ctx.strokeStyle='#f9edcc';ctx.lineWidth=5;
  ctx.beginPath();ctx.roundRect(9,6,78,77,13);ctx.fill();ctx.stroke();
  ctx.fillStyle='#fff4cf';ctx.font='bold 50px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(letter,48,46);
  const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;
  const sprite=new T.Sprite(new T.SpriteMaterial({map:texture,depthTest:true}));
  sprite.visible=false; sprite.scale.set(.47,.47,1);
  return sprite;
}

export function createCourtyardLampSequence(host:HTMLElement,scene:T.Scene,report:(message:string)=>void,flush:()=>Promise<void>,openPreparation:()=>void){
  const panel=document.createElement('section'),title=document.createElement('strong'),note=document.createElement('p');
  panel.id='courtyard-lamp-sequence';panel.dataset.i18nVerbatim='';panel.hidden=true;
  note.setAttribute('role','status');
  const controls=document.createElement('div'); controls.className='lamp-sequence-actions';
  const order=document.createElement('div');order.className='lamp-sequence-order';
  const selects=initial.map((step,index)=>{
    const select=document.createElement('select');
    select.id='lamp-sequence-step-'+(index+1);
    select.append(...letters.map(letter=>new Option(letter,letter)));
    select.value=step;order.append(select);
    return select;
  });
  panel.append(title,note,order,controls);host.append(panel);
  const button=(id:string,fn:()=>void)=>{
    const control=document.createElement('button'); control.type='button';control.id='lamp-sequence-'+id;
    control.hidden=true;control.onclick=()=>{if(!control.hidden&&!control.disabled)fn();};controls.append(control);
    return control;
  };
  const markers=letters.map(letter=>badge(letter));scene.add(...markers);
  let site:Site|null=null, scope='', puzzle:LampPuzzle|null=null;
  let draft:[LampRef|null,LampRef|null]=[null,null];
  let suggested:PreparationPair|null=null;
  let selected=false, nextPoll=0, busy=false, load:AbortController|undefined;
  let active=false, step=0,last:LampLetter|null=null,message='';
  selects.forEach(select=>select.onchange=()=>{selected=true;});

  function closest(view:Site, refs?:readonly LampRef[]){
    const objects=refs?puzzleLamps(view.planet,refs):view.planet.objects.filter(o=>isPlacedCourtyardLamp(o,view.planet.homeManifest));
    return objects.flatMap((object,index)=>object&&lampWithinReach(view.world,view.pose,object)
      ? [{object,index,range:distance(view.pose.position,object.position,view.world.baseRadius)}]:[])
      .sort((a,b)=>a.range-b.range||a.object.id.localeCompare(b.object.id))[0]??null;
  }
  const atSign=()=>!!site?.interactive&&site.pose.grounded&&distance(site.pose.position,site.landmark,site.world.baseRadius)<2.55;
  function accept(published:LampPuzzle|null){
    if(puzzle?.id!==published?.id){
      active=false;step=0;last=null;message='';
    }
    puzzle=published;
    if(site?.mine&&!selected&&published){
      draft=[...published.lamps];
      selects.forEach((node,i)=>node.value=published.sequence[i]);
    }
  }
  async function poll(view:Site){
    const request=load=new AbortController(), key=scope;
    try{
      const response=await fetch('/api/courtyard/lamp-sequence?'+new URLSearchParams({planetId:view.planet.id,visitEpoch:String(view.epoch)}),
        {cache:'no-store',signal:request.signal});
      const published=response.ok?await response.json():null;
      if(key===scope&&load===request)accept(published);
    }catch{if(key===scope&&load===request)accept(null);}
    finally{if(load===request)load=undefined;}
  }
  async function save(withdraw=false){
    if(!site?.mine||!atSign()||busy)return;
    const sequence=selects.map(node=>node.value);
    if(!withdraw&&(!draft[0]||!draft[1]||draft[0].id===draft[1].id||!sequenceValid(sequence))){
      report(label().retry);return;
    }
    const key=scope;
    busy=true;
    try{
      await flush();
      if(scope!==key||!site||!atSign())return;
      const response=await fetch('/api/courtyard/lamp-sequence',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({planetId:site.planet.id,visitEpoch:site.epoch,expected:puzzle?.id??null,lamps:withdraw?null:draft,sequence:withdraw?null:sequence})});
      if(scope!==key)return;
      if(!response.ok)throw Error('Sequence not saved');
      const published=await response.json();
      if(scope!==key)return;
      accept(published);
      selected=false;
      if(!withdraw)report(label().saved);
    }catch{if(scope===key)report(label().retry);}
    finally{busy=false;nextPoll=0;}
  }
  function assign(index:number){
    if(!site?.mine||!site.interactive)return;
    const lamp=closest(site)?.object;
    if(!lamp)return;
    const other=index===0?1:0;
    if(draft[other]?.id===lamp.id)draft[other]=null;
    draft[index]={id:lamp.id,version:lamp.version}; selected=true;
    if(suggested&&(suggested[index].id!==lamp.id||draft.every(Boolean)))suggested=null;
  }
  function check(){
    if(!site?.interactive||!active||!puzzle||step>=3)return;
    const station=closest(site,puzzle.lamps);
    if(!station)return;
    const letter=letters[station.index];
    if(letter===last)return;
    if(letter!==puzzle.sequence[step]){
      message=label().wrong(letter,puzzle.sequence[step]);return;
    }
    message=''; last=letter; step++;
  }
  const assignA=button('mark-a',()=>assign(0)), assignB=button('mark-b',()=>assign(1));
  const prepare=button('prepare',openPreparation);
  const unpin=button('unpin',()=>{suggested=null;});
  const publish=button('publish',()=>void save()), remove=button('remove',()=>void save(true));
  const start=button('start',()=>{if(atSign()&&puzzle){active=true;step=0;last=null;message='';}});
  const confirm=button('confirm',check);
  const stop=button('stop',()=>{active=false;step=0;last=null;message='';});
  return {showPreparedLamps(pair:PreparationPair){suggested=pair;},frame(view:Site|null,now=performance.now()){
    site=view;
    const key=view?view.planet.id+'/'+view.epoch+'/'+view.mine:'';
    if(key!==scope){
      scope=key; load?.abort();load=undefined;draft=[null,null];suggested=null;selected=false;accept(null);nextPoll=0;
      selects.forEach((node,i)=>node.value=initial[i]);
    }
    if(view&&!busy&&!load&&now>=nextPoll){nextPoll=now+1500;void poll(view);}
    if(view&&puzzle&&puzzleLamps(view.planet,puzzle.lamps).some(o=>!o))accept(null);
    const mine=!!view?.mine, nearBoard=atSign(), interact=!!view?.interactive, w=label();
    const currentLamp=view&&interact?(mine?closest(view):active&&puzzle?closest(view,puzzle.lamps):null):null;
    if(last&&view&&puzzle){
      const previous=puzzleLamps(view.planet,puzzle.lamps)[letters.indexOf(last)];
      if(!previous||distance(view.pose.position,previous.position,view.world.baseRadius)>COURTYARD_LAMP_REACH+.14)last=null;
    }
    if(view&&suggested&&puzzleLamps(view.planet,suggested).some(lamp=>!lamp))suggested=null;
    const knownRefs=mine?(suggested??draft):puzzle?.lamps;
    markers.forEach((marker,index)=>{
      const ref=knownRefs?.[index];
      const lamp=view&&ref?puzzleLamps(view.planet,[ref])[0]:null;
      marker.visible=!!lamp&&interact&&(mine||active);
      if(view&&lamp&&marker.visible){
        const radius=view.world.radius(lamp.position)+objectHeight(lamp)+.34;
        marker.position.fromArray(lamp.position).multiplyScalar(radius);
      }
    });
    panel.hidden=!interact||!(mine?(nearBoard||!!currentLamp||!!suggested):!!puzzle&&(nearBoard||active));
    order.hidden=!mine||!nearBoard;
    selects.forEach((node,index)=>{node.setAttribute('aria-label',(document.documentElement.lang.startsWith('zh')?'灯序第 ':'Lamp step ')+(index+1));});
    const show=(node:HTMLButtonElement, visible:boolean, text:string)=>{
      node.hidden=!visible;node.disabled=busy;
      if(node.textContent!==text)node.textContent=text;
    };
    const zh=document.documentElement.lang.startsWith('zh');
    show(prepare,mine&&nearBoard,zh?'布置双灯传讯':'Prepare the lamp relay');
    show(unpin,mine&&!!suggested,zh?'收起找灯提示':'Hide lamp hints');
    show(assignA,mine&&!!currentLamp,w.mark+' A');
    show(assignB,mine&&!!currentLamp,w.mark+' B');
    show(publish,mine&&nearBoard&&!!draft[0]&&!!draft[1],w.publish);
    show(remove,mine&&nearBoard&&!!puzzle,w.remove);
    show(start,!mine&&nearBoard&&!!puzzle&&(!active||step===3),step===3?w.again:w.start);
    show(confirm,!mine&&active&&step<3&&!!currentLamp&&letters[currentLamp.index]!==last,w.check(letters[currentLamp?.index??0]));
    show(stop,!mine&&active,w.stop);
    const name=puzzle&&!mine?w.title+' · '+puzzle.sequence.join(' → '):w.title;
    if(title.textContent!==name)title.textContent=name;
    const status=mine?(suggested?(zh?'走到灯标 A、B 旁，分别用原按钮标记。':'Walk to the A and B markers and mark each nearby lamp.'):w.choose):step===3?w.done:active&&puzzle?message||w.next(puzzle.sequence[step]) :'';
    if(note.textContent!==status)note.textContent=status;
  }};
}
