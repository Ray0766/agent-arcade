import { isLeafPrint } from '../shared/home-leaf-print.ts';
import { leafPrintCanvas, loadLeafPrintAtlas, renderLeafPrint } from './leaf-print-art.ts';

export class HomeLeafPrint {
  readonly root=document.createElement('section');
  private readonly paper=leafPrintCanvas();
  private readonly status=document.createElement('p');
  private request?:AbortController;

  constructor(){
    this.root.id='home-leaf-print';
    this.root.hidden=true;
    this.status.setAttribute('role','status');
    this.paper.canvas.setAttribute('role','img');
    this.root.append(this.status,this.paper.canvas);
  }
  async open(zh:boolean) {
    this.close();
    const request=this.request=new AbortController();
    this.root.hidden=false;
    this.status.hidden=false;
    this.status.textContent=zh?'正在打开你的金叶拓片…':'Opening your leaf rubbing…';
    try{
      const reply=await fetch('/api/home/leaf-print',{cache:'no-store',signal:request.signal});
      if(!reply.ok)throw Error('Leaf print unavailable');
      const print=await reply.json();
      if(this.request!==request)return;
      if(print===null){
        this.status.textContent=zh?'书房还没有拓片。访友时拓一张金叶印，揭纸后就能留到这里。':
          'No leaf rubbing yet. Make one on a visit and keep it here after lifting the paper.';
        return;
      }
      if(!isLeafPrint(print))throw Error('Invalid leaf print');
      const image=await loadLeafPrintAtlas();
      if(this.request!==request)return;
      renderLeafPrint(image,print,this.paper);
      const positions={northwest:['左上','upper left'],northeast:['右上','upper right'],southeast:['右下','lower right'],southwest:['左下','lower left']};
      const colors={ochre:['赭红','ochre red'],pine:['松绿','pine green'],amber:['琥珀','amber']};
      const i=zh?0:1;
      const caption=zh?`${positions[print.direction][i]} · ${colors[print.color][i]}`:
        `${colors[print.color][i]}, tip pointing ${positions[print.direction][i]}`;
      this.paper.canvas.setAttribute('aria-label',zh?'我的金叶拓片，'+caption:'My leaf rubbing, '+caption);
      this.status.textContent=caption;
      this.paper.canvas.hidden=false;
    }catch{
      if(this.request===request)this.status.textContent=zh?'暂时打不开拓片。合上后可重试。':'Could not open the rubbing. Close this page to retry.';
    }
  }
  close(){
    this.request?.abort();
    this.request=undefined;
    this.root.hidden=this.paper.canvas.hidden=true;
  }
}
