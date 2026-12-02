import type {PairView} from '../shared/courtyard-pair.ts';
import {scoreNotes,type Notes} from '../shared/pair-score.ts';
import {PRESENCE_TTL} from '../shared/presence.ts';
import './score-print.css';

import {CHAT_PHOTO_LIMIT} from './visit-chat-png.ts';
const zh=()=>document.documentElement.lang.startsWith('zh');
const text=(cn:string,en:string)=>zh()?cn:en;

async function renderScore(notes:Readonly<Notes>):Promise<Blob>{
  await document.fonts.ready;
  const canvas=document.createElement('canvas');
  canvas.width=1200;canvas.height=660;
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('Cannot draw the score.');
  const paper='#f7ecd5',ink='#294841',line='#c8b593',accent='#416951';
  ctx.fillStyle=paper;ctx.fillRect(0,0,1200,660);
  ctx.strokeStyle=line;ctx.lineWidth=2;ctx.strokeRect(30,30,1140,600);
  ctx.fillStyle=ink;
  ctx.font='600 66px KaiTi, "Songti SC", "Microsoft YaHei", Georgia, serif';
  ctx.fillText(text('合写的小曲','Our little tune'),85,141);
  ctx.textAlign='center';ctx.textBaseline='middle';
  const spread=ctx.createLinearGradient(84,0,1116,0);
  for(const [at,color] of [[0,'#fff8e8'],[.48,'#f4e6ca'],[.5,'#dbc9aa'],[.52,'#f4e6ca'],[1,'#fff8e8']] as const)
    spread.addColorStop(at,color);
  ctx.fillStyle=spread;ctx.fillRect(84,198,1032,295);ctx.strokeRect(84,198,1032,295);

  for(const [part,label] of [text('前三音','Opening'),text('后三音','Reply')].entries()){
    const left=84+516*part;
    ctx.fillStyle=ink;ctx.font='500 37px "Microsoft YaHei", system-ui, sans-serif';
    ctx.fillText(label,left+258,253);
    ctx.strokeStyle=line;
    for(const y of [322,360,398,436]){
      ctx.beginPath();ctx.moveTo(left+44,y);ctx.lineTo(left+472,y);ctx.stroke();
    }
    ctx.font='600 60px Georgia, serif';
    for(const [index,note] of notes.slice(part*3,part*3+3).entries()){
      const x=left+118+index*140,y=446-note*36;
      ctx.fillStyle='#fff8e8';ctx.fillRect(x-26,y-35,52,70);
      ctx.fillStyle=ink;ctx.fillText(String(note),x,y);
    }
  }
  ctx.font='600 38px Georgia, serif';ctx.strokeStyle=accent;
  for(const key of [1,2,3]){
    const x=600+(key-2)*107;
    ctx.beginPath();ctx.roundRect(x-44,527,88,63,8);
    ctx.fillStyle='#fff8e8';ctx.fill();ctx.stroke();
    ctx.fillStyle=ink;ctx.fillText(String(key),x,560);
  }
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>{
    if(blob&&blob.size>0&&blob.size<=CHAT_PHOTO_LIMIT)resolve(blob);
    else reject(Error('Score PNG unavailable.'));
  },'image/png'));
}

interface ScoreSource {
  planetId:string;
  epoch:number;
  selfId:string;
  ready:boolean;
  pair?:PairView;
}
export interface FinalScorePng {
  readonly png:Blob;
  readonly workId:string;
  readonly planetId:string;
  readonly visitEpoch:number;
  allowed():boolean;
  approve():Promise<boolean>;
}

export class ScorePrint {
  /** Set by the shared visit-to-chat attachment integration. */
  deliver?: (image:FinalScorePng)=>Promise<boolean>;
  private dialog=document.createElement('dialog');
  private image=document.createElement('img');
  private send=document.createElement('button');
  private closeButton=document.createElement('button');
  private title=document.createElement('h2');
  private status=document.createElement('p');
  private url?:string;
  private work?: {id:string; allowed:()=>boolean};
  private epoch?:number;
  private departed=false;
  private pulse=0;
  private readonly heartbeat=new EventTarget();

  constructor(private readonly origin:string|null,private readonly source:()=>ScoreSource|null,
    private readonly authorize:(planetId:string)=>Promise<boolean>,private readonly releaseInput:()=>void){
    this.dialog.id='final-score-preview';this.dialog.dataset.i18nVerbatim='';
    this.title.id='final-score-title';this.dialog.setAttribute('aria-labelledby',this.title.id);
    this.status.setAttribute('role','status');
    this.closeButton.type=this.send.type='button';
    this.closeButton.onclick=()=>this.close();
    const actions=document.createElement('div');actions.append(this.closeButton,this.send);
    this.dialog.append(this.title,this.image,this.status,actions);document.body.append(this.dialog);
    this.dialog.addEventListener('cancel',event=>{event.preventDefault();this.close();});
    this.dialog.addEventListener('close',()=>{if(!this.dialog.open&&this.work)this.close();});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)this.close();});
    window.addEventListener('pagehide',()=>this.close());
  }

  receive(sentAt:number){
    this.pulse=sentAt;
    this.heartbeat.dispatchEvent(new Event('pulse'));
  }
  refresh(){
    const visit=this.source();
    if(visit?.ready&&visit.planetId===this.origin&&this.epoch===undefined)this.epoch=visit.epoch;
    if(visit&&this.epoch!==undefined&&(visit.planetId!==this.origin||visit.epoch!==this.epoch))this.departed=true;
    if(this.work&&!this.work.allowed())this.close();
  }
  private selection(){
    const visit=this.source(),pair=visit?.pair;
    if(!visit?.ready||this.departed||!visit.selfId||visit.planetId!==this.origin||visit.epoch!==this.epoch||
        performance.now()-this.pulse>=PRESENCE_TTL||pair?.site.kind!=='score'||pair.role!=='guest'||pair.phase!=='done'||
        pair.finished?.includes('guest')||!pair.confirmed.includes('owner')||!pair.confirmed.includes('guest')||!pair.score)return;
    const notes=scoreNotes(pair.score);
    if(notes?.length===6&&notes.every(note=>note===1||note===2||note===3))return {visit,pair,notes};
  }
  available(id:string){return this.selection()?.pair.id===id;}
  get keepingRound(){return this.dialog.open&&!!this.work?.allowed();}

  private close(){
    this.work=undefined;
    this.send.onclick=null;
    this.heartbeat.dispatchEvent(new Event('pulse'));
    if(this.url){URL.revokeObjectURL(this.url);this.url=undefined;}
    this.image.removeAttribute('src');
    if(this.dialog.open)this.dialog.close();
  }
  private fresh(after:number,allowed:()=>boolean){
    return new Promise<boolean>(resolve=>{
      const finish=(ok:boolean)=>{clearTimeout(timeout);this.heartbeat.removeEventListener('pulse',check);resolve(ok);};
      const check=()=>{if(!allowed())finish(false);else if(this.pulse>=after)finish(true);};
      const timeout=setTimeout(()=>finish(false),PRESENCE_TTL);
      this.heartbeat.addEventListener('pulse',check);
      check();
    });
  }

  async open(id:string){
    const selection=this.selection();
    if(this.work||!selection||selection.pair.id!==id||document.querySelector('dialog[open]'))return;
    const {visit,pair,notes}=selection;
    const allowed=()=>{
      const live=this.selection();
      return this.work===work&&live?.visit.selfId===visit.selfId&&live.pair.id===id&&live.pair.revision===pair.revision&&
        live.pair.site.id===pair.site.id&&live.pair.site.version===pair.site.version&&live.notes.every((note,i)=>note===notes[i]);
    };
    const work={id,allowed};
    const approve=async()=>{
      try{
        if(allowed()&&await this.fresh(performance.now(),allowed)&&await this.authorize(visit.planetId)&&allowed())return true;
      }catch{/* Offline and revoked visits close the preview. */}
      if(this.work===work)this.close();
      return false;
    };
    this.work=work;
    this.title.textContent=text('定稿谱图','Final score');
    this.image.alt=text('前三音 '+notes.slice(0,3).join('、')+'，后三音 '+notes.slice(3).join('、'),
      'Opening '+notes.slice(0,3).join(', ')+', reply '+notes.slice(3).join(', '));
    this.closeButton.textContent=text('返回院落','Back to courtyard');
    this.send.textContent=text('带回私聊','Bring back to chat');this.send.hidden=true;
    this.status.textContent=text('正在生成谱图…','Preparing your score…');this.image.hidden=true;
    this.releaseInput();this.dialog.showModal();this.closeButton.focus();
    try{
      if(!await approve())return;
      const png=await renderScore(notes);
      if(!allowed())return;
      const delivery:FinalScorePng=Object.freeze({png,workId:id,planetId:visit.planetId,visitEpoch:visit.epoch,allowed,approve});
      this.url=URL.createObjectURL(png);this.image.src=this.url;this.image.hidden=false;this.status.textContent='';
      this.send.hidden=!this.deliver;this.send.disabled=false;
      this.send.onclick=async()=>{
        this.send.disabled=true;
        try{if(await approve()&&allowed()&&await this.deliver?.(delivery))return;}
        catch{/* Keep the same PNG available for retry. */}
        if(allowed()){
          this.status.textContent=text('未能带回私聊，请重试。','Could not bring back the score. Try again.');
          this.send.disabled=false;
        }
      };
    }catch{
      if(allowed())this.status.textContent=text('未能生成谱图。','Could not prepare the score.');
    }
  }
}
