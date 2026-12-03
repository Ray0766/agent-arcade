import { collectPotterySample, type PotterySampleOffer } from './pottery-sample-api.ts';
import { isPotterySampleVersion, type PotterySample } from '../shared/courtyard-pottery-sample.ts';
import { isHomePottery } from '../shared/home.ts';
import { showSampleComparison } from './pottery-sample-comparison.ts';
import './pottery-sample-pickup.css';

export function createPotterySamplePickup(host: HTMLElement, notice: (text: string) => void) {
  const button=document.createElement('button');
  button.id='courtyard-pottery-sample-pickup';
  button.type='button';
  button.dataset.i18nVerbatim='';
  button.hidden=true;
  host.append(button);
  let offer: PotterySampleOffer | null=null, busy=false, accepted:string|null=null;
  let generation=0;
  let comparison: ReturnType<typeof showSampleComparison> | undefined;
  const identity=(value:PotterySampleOffer|null)=>value && JSON.stringify([value.planetId,value.visitEpoch,value.version]);
  const chinese=()=>document.documentElement.lang.startsWith('zh');
  function paint() {
    button.hidden=!offer || identity(offer)===accepted || !!comparison;
    button.disabled=busy;
    const label=chinese()?'收下陶罐样题':'Take pottery sample';
    if(button.textContent!==label)button.textContent=label;
  }
  function closeComparison(restore:boolean) {
    comparison?.close();
    comparison=undefined;
    paint();
    if(restore&&!button.hidden)button.focus({preventScroll:true});
  }
  window.addEventListener('keydown',event=>{
    if(event.key!=='Escape' || !comparison || busy)return;
    event.preventDefault();event.stopImmediatePropagation();
    closeComparison(true);
  },true);
  async function take(expectedPersonalVersion?:string) {
    if(!offer||busy)return;
    const selection=offer;
    const current=generation;
    busy=true; paint();
    comparison?.sending();
    try{
      const reply=await collectPotterySample(selection,expectedPersonalVersion);
      if(current!==generation)return;
      if(reply.ok){
        accepted=identity(selection);
        closeComparison(false);
        if(expectedPersonalVersion) notice(chinese()?'已换领新样。回家捏罐时可对照。':'New reference kept for your pottery editor.');
        else notice(chinese()?'已收下样题。回家选一座绿植架，打开「捏陶罐」照样做。'
          :'Sample kept. At home, select a greenery shelf and open the pottery editor.');
      } else if(reply.status===409){
        const conflict=await reply.json();
        if(current!==generation)return;
        const valid=(s?:PotterySample)=>isPotterySampleVersion(s?.version)&&isHomePottery(s?.pottery);
        if(!expectedPersonalVersion && conflict.code==='sample-replacement-required' &&
          valid(conflict.personal) && valid(conflict.offered) && conflict.offered.version===selection.version) {
          comparison=showSampleComparison(host,conflict.personal,conflict.offered,
            ()=>closeComparison(true),()=>void take(conflict.personal.version));
        } else {
          closeComparison(false);
          notice(chinese()?'样题有变化，请在木牌旁重新查看。':'The sample changed. Check the sign again.');
        }
      } else {
        closeComparison(false);
        notice(chinese()?'暂时收不到样题，请回木牌旁重试。':'The sample could not be collected. Try again by the sign.');
      }
    }catch{
      if(current!==generation)return;
      closeComparison(false);
      notice(chinese()?'暂时收不到样题，请重试。':'The sample could not be collected. Try again.');
    }finally{if(current===generation){busy=false;paint();}}
  }
  button.onclick=()=>{if(!button.hidden)void take();};
  return { frame(next: PotterySampleOffer | null) {
    if(offer?.planetId!==next?.planetId || offer?.visitEpoch!==next?.visitEpoch || offer?.version!==next?.version) {
      generation++; busy=false;
      if(comparison)closeComparison(false);
    }
    offer=next;paint();
  } };
}
