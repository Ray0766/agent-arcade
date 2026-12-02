import { LEAF_PRINT_COLORS, LEAF_PRINT_DIRECTIONS } from '../shared/home-leaf-print.ts';
import { KeepLeafPrint } from './keep-leaf-print.ts';
import { leafPrintCanvas as canvas, LEAF_PRINT_WIDTH as WIDTH, LEAF_PRINT_HEIGHT as HEIGHT, loadLeafPrintAtlas, renderLeafPrint } from './leaf-print-art.ts';
import './golden-leaf-rubbing.css';

type Point = { x:number; y:number };
const BRUSH=53, REVEAL_AT=.88;
const words={
  zh:{title:'金叶拓印',direction:'叶尖方向', directions:['左上','右上','右下','左下'], color:'拓印颜色', colors:['赭红','松绿','琥珀'],
    rub:'按住纸面来回擦，叶脉会一点点显出来。也可用方向键擦。', reveal:'揭纸', cancel:'取消并拿回金叶', close:'收纸，拿回金叶',
    done:'纸揭开了。', paper:'拓印纸，用鼠标、触控或方向键擦印', progress:'拓印进度', load:'正在铺纸…', error:'纸面没能展开，可取消并拿回金叶。'},
  en:{title:'Golden leaf rubbing',direction:'Leaf tip', directions:['Upper left','Upper right','Lower right','Lower left'], color:'Ink', colors:['Ochre red','Pine green','Amber'],
    rub:'Rub across the paper to reveal the veins. Arrow keys also rub.', reveal:'Lift the paper', cancel:'Cancel and take back the leaf', close:'Put the print away and keep the leaf',
    done:'The paper is lifted.', paper:'Rubbing paper. Use the pointer, touch or arrow keys to rub.', progress:'Rubbing progress', load:'Laying out the paper…', error:'The paper could not open. Cancel to take back the leaf.'},
};
const bound=(value:number,max:number)=>Math.max(0,Math.min(max,value));

export class GoldenLeafRubbing {
  private readonly dialog=document.createElement('dialog');
  private readonly surface=canvas();
  private readonly silhouette=canvas();
  private readonly rubbing=canvas();
  private readonly inked=canvas();
  private readonly cover=canvas();
  private readonly keep=new KeepLeafPrint();
  private atlas?: HTMLImageElement;
  private visitScope?: string;
  private readonly direction:HTMLSelectElement;
  private readonly color:HTMLSelectElement;
  private readonly message:HTMLElement;
  private readonly progress:HTMLProgressElement;
  private readonly reveal:HTMLButtonElement;
  private readonly close:HTMLButtonElement;
  private samplePoints:number[]=[];
  private finished=false;
  private failed=false;
  private pointer?:number;
  private previous?:Point;
  private cursor:Point={x:WIDTH/2,y:HEIGHT/2};
  private onClose?:()=>void;

  constructor() {
    this.dialog.id='golden-leaf-rubbing';
    this.dialog.dataset.i18nVerbatim='';
    this.dialog.setAttribute('aria-labelledby','golden-leaf-rubbing-title');
    this.dialog.innerHTML=`
      <h2 id="golden-leaf-rubbing-title"></h2>
      <div class="leaf-rubbing-options"><label><span></span><select id="leaf-rubbing-direction"></select></label>
      <label><span></span><select id="leaf-rubbing-color"></select></label></div>
      <div class="leaf-rubbing-paper"></div><progress max="100" value="0"></progress>
      <p role="status"></p><div class="leaf-rubbing-actions"><button type="button" data-leaf-return></button>
      <button type="button" class="primary" data-leaf-reveal></button></div>`;
    this.direction=this.dialog.querySelector('#leaf-rubbing-direction')!;
    this.color=this.dialog.querySelector('#leaf-rubbing-color')!;
    this.message=this.dialog.querySelector('[role=status]')!;
    this.progress=this.dialog.querySelector('progress')!;
    this.reveal=this.dialog.querySelector('[data-leaf-reveal]')!;
    this.close=this.dialog.querySelector('[data-leaf-return]')!;
    this.dialog.querySelector('.leaf-rubbing-actions')!.before(this.keep.root);
    document.body.append(this.dialog);
    const paper=this.surface.canvas;
    paper.tabIndex=0;
    this.dialog.querySelector('.leaf-rubbing-paper')!.append(paper);
    this.close.onclick=()=>this.stop();
    this.reveal.onclick=()=>{
      if (this.reveal.disabled || !this.dialog.open) return;
      this.finished=true;
      this.paint();
      if (this.visitScope) void this.keep.open(this.visitScope,this.print());
      this.close.focus({preventScroll:true});
    };
    this.direction.onchange=this.color.onchange=()=>this.reset();
    this.dialog.addEventListener('close',()=>{ if(!this.dialog.open) this.release(); });
    paper.onpointerdown=event=>{
      if (this.finished || !this.samplePoints.length || this.pointer!==undefined || event.button!==0) return;
      this.pointer=event.pointerId;
      paper.setPointerCapture(event.pointerId);
      this.stroke(this.point(event));
    };
    paper.onpointermove=event=>{ if (event.pointerId===this.pointer) this.stroke(this.point(event)); };
    paper.onlostpointercapture=()=>{ this.pointer=undefined; this.previous=undefined; };
    paper.onkeydown=event=>{
      const delta={ArrowLeft:[-18,0],ArrowRight:[18,0],ArrowUp:[0,-18],ArrowDown:[0,18]}[event.key];
      if(!delta||this.finished||!this.samplePoints.length)return;
      event.preventDefault();
      const to={x:bound(this.cursor.x+delta[0],WIDTH),y:bound(this.cursor.y+delta[1],HEIGHT)};
      this.previous=this.cursor;
      this.stroke(to);
      this.previous=undefined;
    };
  }

  get open() { return this.dialog.open; }
  start(scope:string,onClose:()=>void) {
    if (this.open || document.querySelector('dialog[open]')) return false;
    this.onClose=onClose;
    this.visitScope=scope;
    this.failed=false;
    this.direction.selectedIndex=0;
    this.color.selectedIndex=0;
    this.dialog.showModal();
    this.reset();
    if (!this.atlas) void loadLeafPrintAtlas().then(image=>{ this.atlas=image; this.reset(); },()=>{ this.failed=true; this.paint(); });
    this.direction.focus({preventScroll:true});
    return true;
  }
  stop() {
    if(this.open)this.dialog.close();
    this.release();
  }
  private release() {
    this.keep.close();
    this.visitScope=undefined;
    const done=this.onClose;
    this.onClose=undefined;
    this.pointer=undefined;
    this.previous=undefined;
    done?.();
  }
  private point(event:PointerEvent) {
    const bounds=this.surface.canvas.getBoundingClientRect();
    return {x:(event.clientX-bounds.left)*WIDTH/bounds.width,y:(event.clientY-bounds.top)*HEIGHT/bounds.height};
  }

  private print() {
    return {direction: LEAF_PRINT_DIRECTIONS[Math.max(0,this.direction.selectedIndex)],
      color: LEAF_PRINT_COLORS[Math.max(0,this.color.selectedIndex)]};
  }

  private reset() {
    if(!this.open)return;
    this.finished=false;
    this.previous=undefined;
    this.cursor={x:WIDTH/2,y:HEIGHT/2};
    this.cover.clearRect(0,0,WIDTH,HEIGHT);
    this.silhouette.clearRect(0,0,WIDTH,HEIGHT);
    this.rubbing.clearRect(0,0,WIDTH,HEIGHT);
    this.samplePoints=[];
    if(this.atlas) {
      renderLeafPrint(this.atlas,this.print(),this.rubbing,this.silhouette);
      const data=this.silhouette.getImageData(0,0,WIDTH,HEIGHT).data;
      for(let y=0;y<HEIGHT;y+=7)for(let x=0;x<WIDTH;x+=7){
        const index=(y*WIDTH+x)*4+3;
        if(data[index]>160)this.samplePoints.push(index);
      }
    }
    this.progress.value=0;
    this.paint();
  }

  private stroke(to:Point) {
    const from=this.previous??to;
    this.cover.strokeStyle=this.cover.fillStyle='#000';
    this.cover.lineWidth=BRUSH;
    this.cover.lineCap='round';
    this.cover.beginPath();
    this.cover.moveTo(from.x,from.y);
    this.cover.lineTo(to.x+.01,to.y);
    this.cover.stroke();
    this.previous=this.cursor=to;
    const rubbed=this.cover.getImageData(0,0,WIDTH,HEIGHT).data;
    const coverage=this.samplePoints.filter(index=>rubbed[index]>128).length / this.samplePoints.length;
    this.progress.value=Math.min(100,Math.floor(100*coverage/REVEAL_AT));
    this.paint();
  }

  private paint() {
    if(!this.open)return;
    const zh=document.documentElement.lang.startsWith('zh'), w=zh?words.zh:words.en;
    this.dialog.querySelector('h2')!.textContent=w.title;
    this.direction.previousElementSibling!.textContent=w.direction;
    this.color.previousElementSibling!.textContent=w.color;
    for(const [select,labels] of [[this.direction,w.directions],[this.color,w.colors]] as const){
      const chosen=Math.max(0,select.selectedIndex);
      if(select.options[0]?.text!==labels[0]){
        select.replaceChildren(...labels.map(label=>new Option(label)));
        select.selectedIndex=chosen;
      }
      select.disabled=this.finished;
    }
    this.surface.canvas.setAttribute('aria-label',w.paper);
    this.progress.setAttribute('aria-label',w.progress);
    this.progress.hidden=this.finished;
    this.reveal.textContent=w.reveal;
    this.reveal.hidden=this.finished;
    this.reveal.disabled=this.progress.value<100;
    this.close.textContent=this.finished?w.close:w.cancel;
    const status=this.finished?w.done:this.failed?w.error:!this.samplePoints.length?w.load:w.rub;
    if(this.message.textContent!==status)this.message.textContent=status;
    this.surface.clearRect(0,0,WIDTH,HEIGHT);
    if(this.finished){
      this.surface.drawImage(this.rubbing.canvas,0,0);
      return;
    }
    this.surface.globalAlpha=.09;
    this.surface.drawImage(this.silhouette.canvas,0,0);
    this.surface.globalAlpha=1;
    this.inked.clearRect(0,0,WIDTH,HEIGHT);
    this.inked.drawImage(this.rubbing.canvas,0,0);
    this.inked.globalCompositeOperation='destination-in';
    this.inked.drawImage(this.cover.canvas,0,0);
    this.inked.globalCompositeOperation='source-over';
    this.surface.drawImage(this.inked.canvas,0,0);
  }
}
