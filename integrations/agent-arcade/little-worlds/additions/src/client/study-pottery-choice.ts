import type {PotteryChoice} from '../shared/pair-pottery.ts';
import type {HomePottery} from '../shared/home.ts';

export class StudyPotteryChoice {
  private confirmation?:{work:string; cancel:()=>void};
  frame(work?:string){if(this.confirmation && this.confirmation.work!==work)this.confirmation.cancel();}
  private confirm(work:string,old:HomePottery) {
    const box=document.createElement('div'), message=document.createElement('p');
    const zh=document.documentElement.lang.startsWith('zh');
    const glazes={original:zh?'原釉':'original',celadon:zh?'青瓷':'celadon',terracotta:zh?'陶土红':'terracotta'};
    message.textContent=zh?`书房已有${glazes[old.glaze]}陶罐（腹 ${Math.round(old.belly*100)}%，口 ${Math.round(old.mouth*100)}%）。换成刚合捏的这一只？`:
      `Replace your ${glazes[old.glaze]} pot (belly ${Math.round(old.belly*100)}%, rim ${Math.round(old.mouth*100)}%) with this one?`;
    box.append(message);
    document.querySelector('#pair-pottery-wheel')!.append(box);
    return new Promise<boolean>(resolve=>{
      const finish=(keep:boolean)=>{this.confirmation=undefined;box.remove();resolve(keep);};
      this.confirmation={work,cancel:()=>finish(false)};
      for(const [name,value] of [[zh?'确认换新':'Replace',true],[zh?'保留旧件':'Keep old pot',false]] as const){
        const b=document.createElement('button');b.textContent=name;b.onclick=()=>finish(value);box.append(b);
      }
    });
  }
  async choose(workId:string,intent:PotteryChoice,current:()=>string|undefined) {
    const post=async(body:object)=>{
      const r=await fetch('/api/pair-pottery-choice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if(!r.ok)throw Error('Pottery choice unavailable');
      return r.json();
    };
    const old=intent==='keep'?await post({workId}):null;
    if(current()!==workId)return false;
    if(old && old.workId!==workId && !await this.confirm(workId,old.pottery))return false;
    if(current()!==workId)return false;
    await post({workId,intent,expectedWorkId:old?.workId??null});
    return true;
  }
}
