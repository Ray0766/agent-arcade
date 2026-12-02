import type { MinimapPoint, MinimapTerrain, MinimapWays, PlanetMinimapFrame, PlanetMinimapOptions, PlanetMinimap } from './planet-minimap-contract.ts';
import './planet-minimap.css';

const WIDTH=320, HEIGHT=160, INSET=17;
const COLUMNS=100, ROWS=50;
const CORNER_METRES=13;
const low=[112,154,117], high=[204,211,158];
type View={x:number;y:number;metresPerPixel:number};

function fit(points:readonly MinimapPoint[]):View {
  const xs=points.map(p=>p.x), ys=points.map(p=>p.y);
  const left=Math.min(...xs), right=Math.max(...xs), top=Math.min(...ys), bottom=Math.max(...ys);
  const metresPerPixel=Math.max(15/WIDTH,(right-left+5)/(WIDTH-2*INSET),(bottom-top+5)/(HEIGHT-2*INSET));
  return {x:(left+right)/2,y:(top+bottom)/2,metresPerPixel};
}

function fitCorner(player: MinimapPoint, previous: View | null): View {
  const scale = CORNER_METRES / WIDTH;
  // Keep the map steady across short moves and turns, then pan at the safe edge.
  if (previous && Math.abs(player.x - previous.x) <= 2.25 && Math.abs(player.y - previous.y) <= 1.32) return previous;
  return { x: player.x, y: player.y, metresPerPixel: scale };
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

function drawCornerPinLeaders(canvas: HTMLCanvasElement, pins: CornerPins) {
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

function drawWays(canvas: HTMLCanvasElement, view: View, ways?: MinimapWays, corner = false) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  if (!ways) return;
  ctx.lineCap = 'round';
  const routes = corner ? [
    { lines: [...ways.stone,...ways.courtyard], colour: '#fff0c8', outline: 12, width: 8 },
    { lines: ways.courtyard, colour: '#a84e20', outline: 0, width: 4.5 },
  ] : [
    { lines: ways.stone, colour: '#f1e5cc', outline: 6, width: 3.5 },
    { lines: ways.courtyard, colour: '#e8b16d', outline: 6, width: 3.5 },
  ];
  for (const { lines, colour, outline, width } of routes) {
    ctx.beginPath();
    for (const [a, b] of lines) {
      const from = pixels(a, view), to = pixels(b, view);
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
    }
    if (outline) {
      ctx.lineWidth = outline;
      ctx.strokeStyle = corner ? '#31473a' : '#4d574b';
      ctx.stroke();
    }
    ctx.lineWidth = width;
    ctx.strokeStyle = colour;
    ctx.stroke();
  }
  for (const junction of ways.junctions) {
    const { x, y } = pixels(junction, view);
    ctx.beginPath();
    ctx.arc(x, y, corner ? 4 : 2.5, 0, Math.PI * 2);
    ctx.fillStyle = '#fff2cf';
    ctx.fill();
    if (corner) { ctx.lineWidth=2;ctx.strokeStyle='#31473a';ctx.stroke(); }
  }
  if (ways.plaque && !corner) {
    const { x, y } = pixels(ways.plaque, view);
    ctx.fillStyle = '#63432e';
    ctx.fillRect(x - 6, y - 5, 12, 9);
    ctx.fillRect(x - 1, y + 4, 2, 4);
    ctx.fillStyle = '#fff2cf';
    ctx.fillRect(x - 4, y - 3, 8, 5);
  }
}

const zh={open:'小地图',close:'关闭地图',north:'北',you:'你的位置',dock:'码头',courtyard:'公共院落',route:'前往公共院落',dockRoute:'寻找返航飞船',residentRoute:'寻找居民',stone:'石板路',courtWay:'院落方向',plaque:'院落牌'};
const en={open:'Local map',close:'Close map',north:'N',you:'You are here',dock:'Dock',courtyard:'Public courtyard',route:'Directions to courtyard',dockRoute:'Find the ship back',residentRoute:'Find resident',stone:'Stone path',courtWay:'Toward courtyard',plaque:'Courtyard sign'};

export function createPlanetMinimap(options:PlanetMinimapOptions):PlanetMinimap {
  const corner=!!options.corner;
  const prefix=corner?'corner-minimap':'planet-minimap';
  const launcher=document.createElement('button');
  const cornerMount=corner?document.createElement('aside'):null;
  let cornerVisit:string|null=null, pinned=false, cornerVisible=false;
  if(cornerMount){
    cornerMount.className='corner-minimap';
    cornerMount.dataset.i18nVerbatim='';
    document.body.append(cornerMount);
  }
  launcher.id=prefix+'-open';launcher.type='button';launcher.hidden=true;
  launcher.setAttribute('aria-expanded','false');launcher.setAttribute('aria-controls',prefix+'-panel');
  if(!corner)launcher.setAttribute('aria-haspopup','dialog');
  const mount=cornerMount??document.querySelector('#world-guide-minimap-slot');
  const panel=document.createElement('section');
  panel.id=prefix+'-panel';panel.hidden=true;
  if(!corner)panel.setAttribute('role','dialog');
  panel.setAttribute('aria-labelledby',prefix+'-title');
  panel.innerHTML='<header><h2 id="planet-minimap-title"></h2><button type="button" id="planet-minimap-close">×</button></header>'
    +'<div class="planet-minimap-plot"><canvas width="320" height="160" aria-hidden="true"></canvas><canvas class="planet-minimap-ways" width="320" height="160" aria-hidden="true"></canvas><span class="planet-minimap-north"></span></div>'
    +'<ul class="planet-minimap-key"></ul><button type="button" id="planet-minimap-courtyard"></button>';
  if(corner){
    for(const child of panel.querySelectorAll<HTMLElement>('[id]'))child.id=child.id.replace('planet-minimap',prefix);
  }
  mount?.append(launcher,panel);
  const title=panel.querySelector<HTMLHeadingElement>('h2')!;
  const canvas=panel.querySelector<HTMLCanvasElement>('canvas')!;
  const plot=canvas.parentElement!;
  const waysCanvas=panel.querySelector<HTMLCanvasElement>('.planet-minimap-ways')!;
  const leaders=corner?document.createElement('canvas'):null;
  if(leaders){
    leaders.width=WIDTH;leaders.height=HEIGHT;leaders.className='corner-minimap-leaders';
    leaders.setAttribute('aria-hidden','true');waysCanvas.after(leaders);
  }
  const north=panel.querySelector<HTMLElement>('.planet-minimap-north')!;
  const legend=panel.querySelector<HTMLUListElement>('ul')!;
  const exit=panel.querySelector<HTMLButtonElement>('#'+prefix+'-close')!;
  const route=panel.querySelector<HTMLButtonElement>('#'+prefix+'-courtyard')!;
  const youPin=document.createElement('span');
  const dockPin=document.createElement('button');
  const courtyardPin=document.createElement('button');
  const residentPin=document.createElement('button');
  const markers={you:youPin,dock:dockPin,courtyard:courtyardPin,resident:residentPin};
  youPin.setAttribute('aria-hidden','true');
  for (const [kind,marker] of Object.entries(markers)) {
    marker.className='planet-minimap-pin';marker.dataset.kind=kind;
    marker.hidden=true;plot.append(marker);
    if(marker instanceof HTMLButtonElement){
      marker.id=prefix+'-'+kind+'-pin';
      if(corner){marker.disabled=true;marker.setAttribute('aria-hidden','true');}
      marker.type='button';
    }
  }
  const types=['you','dock','courtyard'] as const;
  const keys=types.map(kind=>{
    const li=document.createElement('li');li.dataset.kind=kind;legend.append(li);return li;
  });
  const wayKinds=['stone','courtWay','plaque'] as const;
  const wayKeys=wayKinds.map(kind=>{
    const li=document.createElement('li');li.dataset.kind=kind;li.hidden=true;legend.append(li);return li;
  });
  const residentKey=document.createElement('li');
  residentKey.dataset.kind='resident';residentKey.hidden=true;
  const residentName=document.createElement('span');
  const residentStatus=document.createElement('small');
  residentKey.append(residentName,residentStatus);legend.append(residentKey);
  let current:PlanetMinimapFrame|null=null, view:View|null=null, painted:MinimapTerrain|null=null;
  let textLanguage='';
  let drawnWays:MinimapWays|undefined, waysView:View|null=null;
  let visibleWayKeys='', leaderKey='';
  function copy(){
    const lang=document.documentElement.lang.startsWith('zh')?'zh':'en';
    if(textLanguage===lang)return;
    textLanguage=lang;
    const words=lang==='zh'?zh:en;
    launcher.textContent=words.open;exit.setAttribute('aria-label',words.close);north.textContent=words.north;
    types.forEach((kind,i)=>{
      keys[i].textContent=corner&&lang==='zh'&&kind==='you'?'你':corner&&lang==='zh'&&kind==='courtyard'?'院落':words[kind];
    });
    wayKinds.forEach((kind,i)=>{wayKeys[i].textContent=words[kind];});
    route.textContent=words.route;courtyardPin.setAttribute('aria-label',words.route);
    dockPin.setAttribute('aria-label',words.dockRoute);
  }
  function close(returnFocus:boolean){
    const focusWasInside=panel.contains(document.activeElement);
    panel.hidden=true;launcher.setAttribute('aria-expanded','false');
    if(returnFocus&&focusWasInside&&!launcher.hidden)launcher.focus();
  }
  function render(){
    if(!current||panel.hidden)return;
    const {terrain,player,bearing,ways,dock,canRouteToDock,courtyard,resident}=current;
    const markerPoints={you:player,dock,courtyard,resident:resident?.point};
    const points=Object.values(markerPoints).filter(point=>point!==undefined);
    const oldView=view;
    if(corner) view=fitCorner(player,painted===terrain?view:null);
    else if(!view||painted!==terrain||points.some(point=>{
      const p=pixels(point,view!);return p.x<INSET||p.y<INSET||p.x>WIDTH-INSET||p.y>HEIGHT-INSET;
    })) view=fit(points);
    if(!view)return;
    if(view!==oldView||painted!==terrain){
      painted=terrain;drawTerrain(canvas,terrain,view);
    }
    if(view!==waysView||drawnWays!==ways){
      waysView=view;drawnWays=ways;drawWays(waysCanvas,view,ways,corner);
    }
    const placed=corner?cornerPins(markerPoints,view):null;
    if(leaders&&placed){
      const key=JSON.stringify([placed.dock,placed.courtyard,placed.resident]);
      if(key!==leaderKey){leaderKey=key;drawCornerPinLeaders(leaders,placed);}
    }
    const wayKey=[!!ways?.stone.length,!!ways?.courtyard.length,!!ways?.plaque];
    if(visibleWayKeys!==String(wayKey)){
      visibleWayKeys=String(wayKey);
      wayKey.forEach((shown,i)=>{wayKeys[i].hidden=!shown;});
    }
    youPin.toggleAttribute('data-bearing',bearing!==undefined);
    if(bearing!==undefined)youPin.style.setProperty('--planet-bearing',bearing+'rad');
    if(title.textContent!==terrain.name)title.textContent=terrain.name;
    keys[2].hidden=!courtyard;
    route.hidden=corner||!courtyard;
    if((!resident&&document.activeElement===residentPin)||(!canRouteToDock&&document.activeElement===dockPin)){
      exit.focus({preventScroll:true});
    }
    dockPin.disabled=corner||!canRouteToDock;
    residentKey.hidden=!resident;
    const name=resident?.name??'',status=resident?.status??'';
    if(residentName.textContent!==name)residentName.textContent=name;
    if(residentStatus.textContent!==status)residentStatus.textContent=status;
    residentStatus.hidden=!status;
    if(resident){
      const words=textLanguage==='zh'?zh:en;
      const label=[words.residentRoute,name,status].filter(Boolean).join(' · ');
      if(residentPin.getAttribute('aria-label')!==label)residentPin.setAttribute('aria-label',label);
    }else residentPin.removeAttribute('aria-label');
    for(const kind of Object.keys(markers) as (keyof typeof markers)[]){
      const marker=markers[kind],point=markerPoints[kind];
      marker.hidden=!point;
      if(!point)continue;
      const pin=placed?.[kind], p=pin?.position??pixels(point,view);
      if(pin){
        marker.toggleAttribute('data-map-edge',pin.edge);
        if(pin.edge)marker.style.setProperty('--off-map-bearing',Math.atan2(pin.point.y-p.y,pin.point.x-p.x)+'rad');
      }
      marker.style.left=p.x/WIDTH*100+'%';marker.style.top=p.y/HEIGHT*100+'%';
    }
  }
  launcher.onclick=()=>{
    if(corner){
      pinned=!!cornerVisit;
      return;
    }
    if(!current)return;
    if(!panel.hidden){close(true);return;}
    panel.hidden=false;view=null;launcher.setAttribute('aria-expanded','true');
    render();exit.focus({preventScroll:true});panel.scrollIntoView({block:'nearest'});
  };
  exit.onclick=()=>{
    pinned=false;
    if(corner)launcher.hidden=!cornerVisible;
    close(true);
  };
  const actions=new Map<HTMLButtonElement,()=>boolean>([
    [courtyardPin,()=>!!current?.courtyard&&options.onCourtyard()],
    [dockPin,()=>!!current?.canRouteToDock&&options.onDock()],
    [residentPin,()=>!!current?.resident&&options.onResident(current.resident.id)],
  ]);
  for(const button of actions.keys()){
    button.onclick=event=>{
      let pin=button;
      // Two touch targets can overlap. A pointer click belongs to the closest visible symbol.
      if(event.detail>0){
        let closest=Infinity;
        for(const hit of document.elementsFromPoint(event.clientX,event.clientY)){
          if(!(hit instanceof HTMLButtonElement)||!actions.has(hit)||hit.hidden||hit.disabled)continue;
          const box=hit.getBoundingClientRect();
          const distance=Math.hypot(event.clientX-box.x-box.width/2,event.clientY-box.y-box.height/2);
          if(distance<closest){pin=hit;closest=distance;}
        }
      }
      if(!corner&&actions.get(pin)?.())close(true);
    };
  }
  route.onclick=()=>{if(!corner&&actions.get(courtyardPin)?.())close(true);};

  return {
    cornerPending(visit,visible){
      if(!corner)return false;
      if(cornerVisit!==visit)pinned=false;
      cornerVisit=visit;
      cornerVisible=!!visit&&visible;
      launcher.hidden=!cornerVisible||pinned;
      return cornerVisible&&pinned;
    },
    frame(value){
      const previous=current;
      current=value;copy();
      if(!corner)launcher.hidden=!value;
      else if(value&&panel.hidden){
        panel.hidden=false;
        launcher.setAttribute('aria-expanded','true');
        if(document.activeElement===launcher||document.activeElement===document.body)exit.focus({preventScroll:true});
      }
      if(!value){
        if(!previous)return;
        close(false);painted=null;view=null;
        route.hidden=true;keys[2].hidden=true;residentKey.hidden=true;
        residentName.textContent='';residentStatus.textContent='';residentPin.removeAttribute('aria-label');
        Object.values(markers).forEach(marker=>marker.hidden=true);
        canvas.getContext('2d')?.clearRect(0,0,WIDTH,HEIGHT);
        waysCanvas.getContext('2d')?.clearRect(0,0,WIDTH,HEIGHT);
        leaders?.getContext('2d')?.clearRect(0,0,WIDTH,HEIGHT);
        drawnWays=undefined;waysView=null;visibleWayKeys='';leaderKey='';
        wayKeys.forEach(key=>{key.hidden=true;});
      }else render();
    },
    dispose(){launcher.remove();panel.remove();cornerMount?.remove();},
  };
}
