import { collectPotterySample, type PotterySampleOffer } from './pottery-sample-api.ts';
import './pottery-sample-pickup.css';

export function createPotterySamplePickup(host: HTMLElement, notice: (text: string) => void) {
  const button=document.createElement('button');
  button.id='courtyard-pottery-sample-pickup';
  button.type='button';
  button.dataset.i18nVerbatim='';
  button.hidden=true;
  host.append(button);
  let offer: PotterySampleOffer | null=null, busy=false, accepted:string|null=null;
  const chinese=()=>document.documentElement.lang.startsWith('zh');
  function paint() {
    button.hidden=!offer || offer.version===accepted;
    button.disabled=busy;
    const label=chinese()?'收下陶罐样题':'Take pottery sample';
    if(button.textContent!==label)button.textContent=label;
  }
  button.onclick=async()=>{
    if(!offer||button.hidden||busy)return;
    const selection=offer;
    busy=true; paint();
    try{
      const reply=await collectPotterySample(selection);
      if(reply.ok){
        accepted=selection.version;
        notice(chinese()?'已收下样题。回家选一座绿植架，打开「捏陶罐」照样做。'
          :'Sample kept. At home, select a greenery shelf and open the pottery editor.');
      } else if(reply.status===409)notice(chinese()?'样题已变化，或你已经收过一份。':'The offer changed, or you already have a sample.');
      else notice(chinese()?'暂时收不到样题，请回木牌旁重试。':'The sample could not be collected. Try again by the sign.');
    }catch{
      notice(chinese()?'暂时收不到样题，请重试。':'The sample could not be collected. Try again.');
    }finally{busy=false;paint();}
  };
  return { frame(next: PotterySampleOffer | null) { offer=next;paint(); } };
}
