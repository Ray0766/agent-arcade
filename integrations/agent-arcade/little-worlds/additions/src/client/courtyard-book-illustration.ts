import { CanvasTexture, Mesh, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, type Object3D } from 'three';
import dock from '../assets/home-journal-dock.webp';
import bench from '../assets/courtyard-inspiration.webp';

export type CourtyardIllustration = 'fork' | 'dock' | 'bench';

const textures = new Map<CourtyardIllustration, CanvasTexture>();
const leaf = new PlaneGeometry(.342,.224).rotateX(-Math.PI/2);
const meshName = 'courtyard-illustrated-pages';
const outline = '#36554e';
const paper = '#f4e7c9';

function polygon(c: CanvasRenderingContext2D, color: string, points: Array<[number,number]>) {
  c.beginPath();
  points.forEach(([x,y],i)=>i ? c.lineTo(x,y) : c.moveTo(x,y));
  c.closePath();
  c.fillStyle=color;
  c.fill();
}

function fork(c: CanvasRenderingContext2D) {
  c.fillStyle='#a6cec2'; c.fillRect(0,0,190,205);
  polygon(c,'#7a9b73',[[0,106],[78,93],[190,113],[190,205],[0,205]]);
  polygon(c,'#dcd2af',[[41,100],[57,94],[98,148],[150,110],[165,122],[110,162],[139,205],[105,205],[85,163]]);
  for (const [x,y,w,h] of [[17,38,58,68],[117,60,49,50]]) {
    c.fillStyle='#ebd9b3'; c.fillRect(x,y,w,h);
    polygon(c,'#a36650',[[x-8,y+3],[x+w*.49,y-24],[x+w+8,y+3]]);
    c.fillStyle='#735c46'; c.fillRect(x+w*.43,y+27,w*.24,h-27);
  }
  c.fillStyle=outline; c.fillRect(145,105,5,31); c.fillRect(132,101,31,13);
}

function motif(c: CanvasRenderingContext2D, page: CourtyardIllustration) {
  c.fillStyle=page==='bench'?'#e4d6aa':'#c7d9ca';
  c.beginPath(); c.ellipse(95,98,77,68,0,0,Math.PI*2); c.fill();
  if(page==='fork'){
    c.strokeStyle=outline; c.lineWidth=15; c.lineCap='round'; c.lineJoin='round';
    c.beginPath(); c.moveTo(101,148); c.lineTo(96,106); c.lineTo(61,62);
    c.moveTo(96,106); c.lineTo(136,65); c.stroke();
    for(const [x,y] of [[62,61],[136,64]]){c.fillStyle='#9e5843'; c.beginPath(); c.arc(x,y,12,0,2*Math.PI); c.fill();}
  } else if(page==='dock'){
    polygon(c,outline,[[30,108],[69,79],[117,75],[157,95],[169,111],[130,129],[68,127]]);
    polygon(c,'#e0b675',[[67,81],[100,55],[120,57],[134,80]]);
    polygon(c,'#a96851',[[54,120],[134,119],[110,134],[69,134]]);
    polygon(c,'#f3e4bd',[[45,136],[63,128],[50,148],[33,144]]);
  } else {
    c.fillStyle='#775341';
    c.fillRect(51,92,93,12); c.fillRect(57,106,80,11); c.fillRect(58,117,8,22); c.fillRect(127,117,8,22);
    c.fillRect(54,67,87,9); c.fillRect(54,81,87,8); c.fillRect(56,75,5,18); c.fillRect(134,75,5,18);
    polygon(c,'#9d654d',[[145,122],[168,122],[162,141],[151,141]]);
    polygon(c,outline,[[155,124],[143,107],[155,110],[166,99],[165,114]]);
  }
  c.strokeStyle='#8d8f72'; c.lineWidth=2;
  for (const [x,y,length] of [[31,177,129],[52,188,88]]) { c.beginPath(); c.moveTo(x,y); c.lineTo(x+length,y); c.stroke(); }
}

function textureFor(page: CourtyardIllustration) {
  const existing=textures.get(page);
  if(existing)return existing;
  const canvas=document.createElement('canvas');
  canvas.width=512; canvas.height=336;
  const c=canvas.getContext('2d')!;
  const texture=new CanvasTexture(canvas);
  texture.colorSpace=SRGBColorSpace;
  texture.anisotropy=4;
  textures.set(page,texture);
  c.fillStyle=paper; c.fillRect(0,0,512,336);
  c.strokeStyle='#b6996b'; c.lineWidth=2;
  for(const x of [19,273])c.strokeRect(x,16,220,304);
  c.save(); c.translate(288,48); motif(c,page); c.restore();
  c.save(); c.translate(34,43);
  if(page==='fork')fork(c);
  else { c.fillStyle='#cad5bc'; c.fillRect(0,0,190,205); }
  c.restore();
  c.strokeStyle='#8e8063';
  c.strokeRect(32,41,194,209);
  c.beginPath(); c.moveTo(54,275); c.lineTo(202,275); c.moveTo(77,287); c.lineTo(180,287); c.stroke();
  if(page!=='fork'){
    const image=new Image();
    image.onload=()=>{
      const side=Math.min(image.width,image.height);
      const x=page==='dock'?Math.min(image.width-side,170):Math.min(image.width-side,205);
      c.drawImage(image,x,0,side,side,34,43,190,205);
      c.fillStyle='#ead7af35'; c.fillRect(34,43,190,205);
      texture.needsUpdate=true;
    };
    image.src=page==='dock'?dock:bench;
  }
  return texture;
}

export function attachCourtyardBookIllustration(book: Object3D) {
  const pages=new Mesh(leaf,new MeshStandardMaterial({roughness:1,polygonOffset:true,polygonOffsetFactor:-1}));
  pages.name=meshName;
  // The cream page block from townResidentLedger ends at local y=.0525.
  pages.position.y=.0535;
  pages.visible=false;
  book.add(pages);
  return ()=>pages.material.dispose();
}

export function setCourtyardBookIllustration(reader: Object3D,page: CourtyardIllustration) {
  const mesh=reader.getObjectByName(meshName) as Mesh<PlaneGeometry,MeshStandardMaterial>|undefined;
  if(!mesh)return;
  const map=textureFor(page);
  if(mesh.material.map!==map){
    mesh.material.map=map;
    mesh.material.needsUpdate=true;
  }
  mesh.visible=true;
}
