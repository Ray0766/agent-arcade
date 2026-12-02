import type { MinimapPoint, MinimapTerrain, PlanetMinimapFrame, PlanetMinimapOptions, PlanetMinimap } from './planet-minimap-contract.ts';
import './planet-minimap.css';

const WIDTH=320, HEIGHT=160, INSET=17;
const COLUMNS=100, ROWS=50;
const low=[112,154,117], high=[204,211,158];
type View={x:number;y:number;metresPerPixel:number};

function fit(points:readonly MinimapPoint[]):View {
  const xs=points.map(p=>p.x), ys=points.map(p=>p.y);
  const left=Math.min(...xs), right=Math.max(...xs), top=Math.min(...ys), bottom=Math.max(...ys);
  const metresPerPixel=Math.max(15/WIDTH,(right-left+5)/(WIDTH-2*INSET),(bottom-top+5)/(HEIGHT-2*INSET));
  return {x:(left+right)/2,y:(top+bottom)/2,metresPerPixel};
}

function pixels(p:MinimapPoint,v:View) {
  return {x:WIDTH/2+(p.x-v.x)/v.metresPerPixel,y:HEIGHT/2+(p.y-v.y)/v.metresPerPixel};
}

function drawTerrain(canvas:HTMLCanvasElement, terrain:MinimapTerrain, view:View) {
  const ctx=canvas.getContext('2d');
  if(!ctx)return;
  const sample=document.createElement('canvas');
  sample.width=COLUMNS;sample.height=ROWS;
  const raster=sample.getContext('2d');
  if(!raster)return;
  const values=new Float64Array(COLUMNS*ROWS).fill(NaN);
  const size=(WIDTH/COLUMNS)*view.metresPerPixel;
  let min=Infinity,max=-Infinity;
  for(let row=0;row<ROWS;row++)for(let col=0;col<COLUMNS;col++){
    const h=terrain.heightAt({x:view.x+(col+.5-COLUMNS/2)*size,y:view.y+(row+.5-ROWS/2)*size});
    if(h===null||!Number.isFinite(h))continue;
    values[row*COLUMNS+col]=h;min=Math.min(min,h);max=Math.max(max,h);
  }
  const span=Math.max(.65,max-min);
  const image=raster.createImageData(COLUMNS,ROWS);
  for(let row=0;row<ROWS;row++)for(let col=0;col<COLUMNS;col++){
    const i=row*COLUMNS+col,h=values[i];
    if(!Number.isFinite(h))continue;
    const east=values[i+(col<COLUMNS-1?1:0)], south=values[i+(row<ROWS-1?COLUMNS:0)];
    const dx=Number.isFinite(east)?east-h:0, dy=Number.isFinite(south)?south-h:0;
    const relief=Math.max(-16,Math.min(16,(dx+dy)*34/size));
    const elevation=(h-min)/span;
    // Draw contours at constant altitude in metres. Ignore differences across the projection edge.
    const level=Math.floor(h/.28);
    const contour=(Number.isFinite(east)&&Math.floor(east/.28)!==level)||(Number.isFinite(south)&&Math.floor(south/.28)!==level);
    for(let channel=0;channel<3;channel++){
      image.data[i*4+channel]=low[channel]+(high[channel]-low[channel])*elevation+relief-(contour?14:0);
    }
    image.data[i*4+3]=255;
  }
  raster.putImageData(image,0,0);
  ctx.clearRect(0,0,WIDTH,HEIGHT);ctx.drawImage(sample,0,0,WIDTH,HEIGHT);
}

const zh={open:'小地图',close:'关闭地图',north:'北',you:'你的位置',dock:'码头',courtyard:'公共院落',route:'前往公共院落'};
const en={open:'Local map',close:'Close map',north:'N',you:'You are here',dock:'Dock',courtyard:'Public courtyard',route:'Directions to courtyard'};

type ScreenPin = { point: MinimapPoint; position: MinimapPoint; edge: boolean; };
type CornerPins = Record<'you' | 'dock' | 'courtyard' | 'resident', ScreenPin | undefined>;

function cornerPins(points: Record<keyof CornerPins, MinimapPoint | undefined>, view: View): CornerPins {
  const you = pixels(points.you!, view);
  const result: CornerPins = { you: { point: you, position: you, edge: false }, dock: undefined, courtyard: undefined, resident: undefined };
  const used = [you];
  const inset = 20;
  const inside = (p: MinimapPoint) => p.x >= inset && p.x <= WIDTH-inset && p.y >= inset && p.y <= HEIGHT-inset;
  for (const kind of ['dock', 'courtyard', 'resident'] as const) {
    const source = points[kind];
    if (!source) continue;
    const point = pixels(source, view);
    const dx = point.x-you.x, dy = point.y-you.y;
    const edge = !inside(point);
    const step = edge ? Math.min(
      dx > 0 ? (WIDTH-inset-you.x)/dx : dx < 0 ? (inset-you.x)/dx : Infinity,
      dy > 0 ? (HEIGHT-inset-you.y)/dy : dy < 0 ? (inset-you.y)/dy : Infinity,
    ) : 1;
    const anchor = { x: you.x + step*dx, y: you.y + step*dy };
    const separated = (p: MinimapPoint) => inside(p) && used.every(q => Math.hypot(q.x-p.x,q.y-p.y) >= 35);
    let position = anchor;
    if (!separated(anchor)) {
      const bearing = Math.atan2(dy,dx);
      for (const turn of [0, .25, -.25, .5, -.5, .75, -.75, 1]) {
        const angle = bearing + Math.PI*turn;
        const alternative = { x: anchor.x + 37*Math.cos(angle), y: anchor.y + 37*Math.sin(angle) };
        if (!separated(alternative)) continue;
        position = alternative;
        break;
      }
    }
    result[kind] = { point, position, edge };
    used.push(position);
  }
  return result;
}

function drawPinLeaders(canvas: HTMLCanvasElement, pins: CornerPins) {
  const ctx=canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0,0,WIDTH,HEIGHT);
  for (const pin of [pins.dock,pins.courtyard,pins.resident]) {
    if (!pin || pin.edge || pin.point === pin.position ||
        Math.hypot(pin.point.x-pin.position.x,pin.point.y-pin.position.y) < 3) continue;
    ctx.beginPath();
    ctx.moveTo(pin.point.x,pin.point.y);ctx.lineTo(pin.position.x,pin.position.y);
    ctx.lineWidth=3;ctx.strokeStyle='#294639';ctx.stroke();
    ctx.lineWidth=1.3;ctx.strokeStyle='#fff2cf';ctx.stroke();
    ctx.beginPath();ctx.arc(pin.point.x,pin.point.y,2.6,0,Math.PI*2);ctx.fillStyle='#283e32';ctx.fill();
  }
}

const meetingWords = {
  zh: { title:'主星赴约地图', dock:'登船点', label:'约定地点', board:'码头双行会合牌', nell:'奈尔的苗台', repair:'伊沃的工作台' },
  en: { title:'Main planet meeting map', dock:'Boarding point', label:'Meeting point', board:'Harbour meeting sign', nell:'Nell’s potting bench', repair:'Ivo’s workbench' },
};

export function createPlanetMinimap(options:PlanetMinimapOptions):PlanetMinimap {
  const meeting=options.meeting;
  const prefix=meeting?'meeting-minimap':'planet-minimap';
  const launcher=document.createElement('button');
  launcher.id='planet-minimap-open';launcher.type='button';launcher.hidden=true;
  launcher.setAttribute('aria-expanded','false');launcher.setAttribute('aria-controls','planet-minimap-panel');
  launcher.setAttribute('aria-haspopup','dialog');
  const mount=meeting?document.body:document.querySelector('#world-guide-minimap-slot');
  const dialog=meeting?document.createElement('dialog'):null;
  const panel=dialog??document.createElement('section');
  if(dialog)dialog.dataset.i18nVerbatim='';
  panel.id=prefix+'-panel';panel.hidden=true;if(!dialog)panel.setAttribute('role','dialog');
  panel.setAttribute('aria-labelledby','planet-minimap-title');
  panel.innerHTML='<header><h2 id="planet-minimap-title"></h2><button type="button" id="planet-minimap-close">×</button></header>'
    +'<div class="planet-minimap-plot"><canvas width="320" height="160" aria-hidden="true"></canvas><span class="planet-minimap-north"></span></div>'
    +'<ul class="planet-minimap-key"></ul><button type="button" id="planet-minimap-courtyard"></button>';
  if(dialog){
    for(const child of panel.querySelectorAll<HTMLElement>('[id]'))child.id=child.id.replace('planet-minimap',prefix);
    panel.setAttribute('aria-labelledby',prefix+'-title');
  }else mount?.append(launcher);
  mount?.append(panel);
  const title=panel.querySelector<HTMLHeadingElement>('h2')!;
  const canvas=panel.querySelector<HTMLCanvasElement>('canvas')!;
  const plot=canvas.parentElement!;
  const north=panel.querySelector<HTMLElement>('.planet-minimap-north')!;
  const legend=panel.querySelector<HTMLUListElement>('ul')!;
  const exit=panel.querySelector<HTMLButtonElement>('#'+prefix+'-close')!;
  const route=panel.querySelector<HTMLButtonElement>('#'+prefix+'-courtyard')!;
  const types=['you','dock','courtyard'] as const;
  const dockPin=document.createElement('button');dockPin.type='button';dockPin.id=prefix+'-dock-pin';
  const courtyardPin=document.createElement('button');
  courtyardPin.id=prefix+'-courtyard-pin';courtyardPin.type='button';courtyardPin.hidden=true;
  const markers=types.map(kind=>{
    const marker=kind==='courtyard'?courtyardPin:kind==='dock'?dockPin:document.createElement('span');
    marker.className='planet-minimap-pin';marker.dataset.kind=kind;
    if(kind==='you')marker.setAttribute('aria-hidden','true');
    plot.append(marker);return marker;
  });
  const keys=types.map(kind=>{
    const li=document.createElement('li');li.dataset.kind=kind;legend.append(li);return li;
  });
  const meetingPin=document.createElement('span'),meetingKey=document.createElement('li');
  const leaders=meeting?document.createElement('canvas'):null;
  if(leaders){
    leaders.width=WIDTH;leaders.height=HEIGHT;leaders.className='planet-minimap-leaders';
    leaders.setAttribute('aria-hidden','true');canvas.after(leaders);
    meetingPin.className='planet-minimap-pin';meetingPin.id=prefix+'-meeting-pin';
    meetingPin.dataset.kind=meetingKey.dataset.kind='meeting';
    meetingPin.setAttribute('aria-hidden','true');dockPin.setAttribute('aria-hidden','true');
    plot.append(meetingPin);legend.append(meetingKey);
  }
  let leaderKey='';
  let current:PlanetMinimapFrame|null=null, view:View|null=null, painted:MinimapTerrain|null=null;
  let textLanguage='';
  function copy(){
    const lang=document.documentElement.lang.startsWith('zh')?'zh':'en';
    if(textLanguage===lang)return;
    textLanguage=lang;
    const words=lang==='zh'?zh:en;
    launcher.textContent=words.open;exit.setAttribute('aria-label',words.close);north.textContent=words.north;
    types.forEach((kind,i)=>{keys[i].textContent=words[kind];});
    dockPin.setAttribute('aria-label',lang==='zh'?'寻找返航飞船':'Find the ship back');
    route.textContent=words.route;courtyardPin.setAttribute('aria-label',words.route);
  }
  function close(returnFocus:boolean){
    if(dialog){
      if(dialog.open)dialog.close();
      panel.hidden=true;
      return;
    }
    const focusWasInside=panel.contains(document.activeElement);
    panel.hidden=true;launcher.setAttribute('aria-expanded','false');
    if(returnFocus&&focusWasInside&&!launcher.hidden)launcher.focus();
  }
  function render(){
    if(!current||panel.hidden)return;
    const {terrain,player,dock,courtyard}=current;
    if(!current.canRouteToDock && document.activeElement===dockPin)exit.focus({preventScroll:true});
    dockPin.disabled=!current.canRouteToDock;
    const target=meeting?current.meeting:undefined;
    const points=target?[player,dock,target.point]:courtyard?[player,dock,courtyard]:[player,dock];
    if(!view||painted!==terrain||points.some(point=>{
      const p=pixels(point,view!);return p.x<INSET||p.y<INSET||p.x>WIDTH-INSET||p.y>HEIGHT-INSET;
    })){
      view=fit(points);painted=terrain;drawTerrain(canvas,terrain,view);
    }
    const words=textLanguage==='zh'?meetingWords.zh:meetingWords.en;
    const titleText=meeting?words.title:terrain.name;
    if(title.textContent!==titleText)title.textContent=titleText;
    const placed=target?cornerPins({you:player,dock,courtyard:target.point,resident:undefined},view):null;
    if(target&&placed&&leaders){
      keys[1].textContent=words.dock;panel.dataset.meetingTarget=target.kind;
      const label=words.label+' · '+words[target.kind];
      if(meetingKey.textContent!==label)meetingKey.textContent=label;
      const key=JSON.stringify(placed);
      if(key!==leaderKey){drawPinLeaders(leaders,placed);leaderKey=key;}
      const point=placed.courtyard!.position;
      meetingPin.style.left=point.x/WIDTH*100+'%';meetingPin.style.top=point.y/HEIGHT*100+'%';
      markers[0].toggleAttribute('data-bearing',current.bearing!==undefined);
      if(current.bearing!==undefined)markers[0].style.setProperty('--planet-bearing',current.bearing+'rad');
    }
    route.hidden=keys[2].hidden=!courtyard;
    markers.forEach((marker,i)=>{
      const point=[player,dock,courtyard][i];marker.hidden=!point;
      if(!point)return;
      const p=placed?.[types[i]]?.position??pixels(point,view!);
      marker.style.left=p.x/WIDTH*100+'%';marker.style.top=p.y/HEIGHT*100+'%';
    });
  }
  launcher.onclick=()=>{
    if(!current)return;
    if(!panel.hidden){close(true);return;}
    panel.hidden=false;view=null;launcher.setAttribute('aria-expanded','true');
    render();exit.focus({preventScroll:true});panel.scrollIntoView({block:'nearest'});
  };
  function dismissMeeting(event:Event) {
    if(!dialog?.open || (event instanceof KeyboardEvent ? event.key!=='Escape' : event.target!==dialog))return;
    event.preventDefault();
    event.stopImmediatePropagation();
    close(true);
  }
  if(dialog){
    // Scene shortcuts capture Escape. Take it only while this map owns the dialog.
    window.addEventListener('keydown',dismissMeeting,true);
    document.addEventListener('cancel',dismissMeeting,true);
    dialog.onclose=()=>{
      if(dialog.open)return;
      panel.hidden=true;
      meeting?.onClose();
    };
  }
  exit.onclick=()=>close(true);
  dockPin.onclick=()=>{if(current?.canRouteToDock&&options.onDock())close(true);};
  courtyardPin.onclick=route.onclick=()=>{if(current?.courtyard&&options.onCourtyard())close(true);};

  return {
    openMeeting(){
      if(!dialog||!current?.meeting||dialog.open||document.querySelector('dialog[open]'))return false;
      panel.hidden=false;view=null;
      dialog.showModal();
      render();exit.focus({preventScroll:true});
      return true;
    },
    frame(value){
      const previous=current;
      current=value;copy();
      if(!meeting)launcher.hidden=!value;
      if(!value){
        if(!previous)return;
        close(false);painted=null;view=null;
        route.hidden=true;keys[2].hidden=true;markers.forEach(marker=>marker.hidden=true);
        canvas.getContext('2d')?.clearRect(0,0,WIDTH,HEIGHT);
      }else render();
    },
    dispose(){
      if(dialog){
        window.removeEventListener('keydown',dismissMeeting,true);
        document.removeEventListener('cancel',dismissMeeting,true);
      }
      launcher.remove();panel.remove();
    },

  };
}
