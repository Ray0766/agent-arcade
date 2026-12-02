import {courtyardLandmark} from '../shared/courtyard-arrival.ts';
import {firstLampReachable,lampPuzzleReachable,type LampRef} from '../shared/courtyard-lamp-sequence.ts';
import {GroundWorld} from '../shared/physics/world.ts';
import {isPlacedCourtyardLamp,type PlanetView,type PlacedObject} from '../shared/planets.ts';
import './courtyard-lamp-preparation.css';
import {distance} from '../shared/world.ts';

export type PreparationPair=[LampRef,LampRef];
const wording={
  zh:{
    title:'布置双灯传讯', noSign:'先设置院落到达点，让访客有可走到的木牌。',
    first:'先试摆第一盏灯，再用原按钮确认摆放。', second:'已有一盏自建灯。点选第二盏的位置，查看两盏是否都能从木牌走到。',
    move:'现有灯无法组成一对。可用已建物件选灯移动，也可试摆另一盏。',
    ready:'已有两盏合格的灯。回到地面，按 A、B 提示走近灯并标记，再回木牌发布。',
    firstOK:'木牌可走到这盏灯。可确认摆放，再试第二盏。',
    firstBad:'这盏灯可以摆，但木牌走不到灯旁。换个位置试试。',
    good:'这两盏灯和木牌之间路线可走。可确认摆放，也可换位。',
    bad:'这里能摆灯，但这对灯走不通。试试靠近石板路或远离原灯。',
    invalid:'这里不能摆灯。请按下面的建造提示换位。',
    placing:'用原建造按钮保存，取消会放弃这次试摆。',
    place:'试摆路灯', show:'回地面找这两盏灯', arrival:'设置院落到达点',
  },
  en:{
    title:'Prepare the lamp relay', noSign:'Set a courtyard arrival point to give visitors a reachable sign.',
    first:'Preview your first lamp, then use the normal placement button.', second:'One lamp is in place. Try a spot for the second to check whether both connect to the sign.',
    move:'The existing lamps do not form a pair. Move a saved lamp or preview a new one.',
    ready:'Two lamps are reachable. Return to the ground, find and mark A and B, then publish at the sign.',
    firstOK:'You can walk from the sign to this lamp. Place it, then try a second lamp.',
    firstBad:'This lamp fits here, but the sign has no walkable route to it. Try another spot.',
    good:'Both lamps connect to the sign. Place this lamp or try another spot.',
    bad:'The lamp fits here, but the pair is unreachable. Try closer to the paths or farther from the first lamp.',
    invalid:'A lamp does not fit here. Choose another spot using the placement guidance below.',
    placing:'Use the normal placement controls to save or cancel.',
    place:'Preview a lamp', show:'Find the two lamps on foot', arrival:'Set courtyard arrival point',
  },
};
type Draft=Omit<PlacedObject,'version'|'position'>&{version?:number;position:PlacedObject['position']|null};

function findPair(planet:PlanetView,world:GroundWorld,lamps:PlacedObject[],candidate?:PlacedObject):PreparationPair|null{
  if(lamps.length<2)return null;
  const sign=courtyardLandmark({...planet,mine:false},world);
  if(!sign)return null;
  const ranked=lamps.slice().sort((a,b)=>distance(a.position,sign.position,world.baseRadius)-
    distance(b.position,sign.position,world.baseRadius)||a.id.localeCompare(b.id));
  for(let a=0;a<ranked.length-1;a++)for(let b=a+1;b<ranked.length;b++){
    const one=ranked[a],two=ranked[b];
    if(candidate&&one!==candidate&&two!==candidate)continue;
    const pair:PreparationPair=[{id:one.id,version:one.version},{id:two.id,version:two.version}];
    if(lampPuzzleReachable(planet,world,pair))return pair;
  }
  return null;
}

export function createCourtyardLampPreparation(after:HTMLElement,actions:{
  place():void; show(pair:PreparationPair):void; arrival():void;
}){
  const panel=document.createElement('section'),title=document.createElement('strong'),status=document.createElement('p');
  panel.id='courtyard-lamp-preparation';panel.dataset.i18nVerbatim='';panel.hidden=true;
  status.id='lamp-preparation-status';status.setAttribute('role','status');
  const action=document.createElement('button');action.type='button';action.id='lamp-preparation-action';
  panel.append(title,status,action);after.after(panel);
  let planet:PlanetView|undefined,world:GroundWorld|undefined,pair:PreparationPair|null=null;
  let lamps:PlacedObject[]=[],hasSign=false,enabled=false,active=false,actionKey='';
  let checked='',outcome:keyof typeof wording.zh='placing';
  action.onclick=()=>{
    if(!enabled||action.hidden)return;
    if(!hasSign)actions.arrival();
    else if(pair)actions.show(pair);
    else actions.place();
  };
  return {
    get open(){return active;},
    enter(){active=true;},
    frame(site:PlanetView|null,draft:Draft|null,problem:string|null|undefined,interactive:boolean){
      enabled=interactive;panel.hidden=!site||!active;
      if(!site){active=false;planet=undefined;world=undefined;pair=null;checked='';return;}
      if(!active)return;
      if(!planet||planet.id!==site.id||planet.revision!==site.revision||planet.homeDoor?.version!==site.homeDoor?.version){
        planet=site;world=new GroundWorld(site);checked='';
        lamps=site.objects.filter(o=>isPlacedCourtyardLamp(o,site.homeManifest));
        hasSign=!!courtyardLandmark({...site,mine:false},world);
        pair=hasSign?findPair(site,world,lamps):null;
      }
      const lamp=draft?.kind==='lamp'&&(!draft.version||lamps.some(o=>o.id===draft.id))?draft:null;
      const key=JSON.stringify([lamp,problem]);
      if(key!==checked){
        checked=key;
        if(!hasSign||!lamp?.position)outcome='placing';
        else if(problem)outcome='invalid';
        else{
          const preview:PlacedObject={...lamp,position:lamp.position,version:lamp.version??1};
          const previewPlanet={...site,objects:[...site.objects.filter(o=>o.id!==preview.id),preview]};
          const previewWorld=new GroundWorld(previewPlanet),partners=lamps.filter(o=>o.id!==preview.id);
          outcome=partners.length
            ?findPair(previewPlanet,previewWorld,[...partners,preview],preview)?'good':'bad'
            :firstLampReachable(previewPlanet,previewWorld,preview)?'firstOK':'firstBad';
        }
      }
      const text=wording[document.documentElement.lang.startsWith('zh')?'zh':'en'];
      const state=!hasSign?'noSign':lamp?outcome:pair?'ready':lamps.length>1?'move':lamps.length?'second':'first';
      if(title.textContent!==text.title)title.textContent=text.title;
      if(status.textContent!==text[state])status.textContent=text[state];
      status.dataset.result=state;
      const mode=!hasSign?'arrival':pair?'show':'place';
      if(actionKey!==text[mode]){actionKey=text[mode];action.textContent=actionKey;}
      action.hidden=hasSign&&!!lamp;action.disabled=!interactive;

    },
  };
}
