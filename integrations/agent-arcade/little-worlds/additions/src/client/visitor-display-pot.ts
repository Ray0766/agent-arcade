import type { Object3D } from 'three';
import type { HomePottery } from '../shared/home.ts';
import { buildHomePottery } from './home-furniture-models.ts';
import { potteryClosePreview } from './pottery-close-preview.ts';

type Exhibit = {model:Object3D; pottery:HomePottery};

export function createVisitorDisplayPot(host: HTMLElement, releaseView: ()=>void) {
  const button=document.createElement('button');
  button.id='visitor-inspect-exhibit-pot';
  button.type='button';
  button.className='quiet';
  button.style.pointerEvents='auto';
  button.hidden=true;
  button.dataset.i18nVerbatim='';
  host.append(button);
  let offer:Exhibit|null=null;
  let inspected: {model:Object3D; scope:string}|null=null;
  let scope:string|null=null;
  button.onclick=()=>{
    if(!offer||!scope||button.hidden)return;
    const selected=offer;
    const zh=document.documentElement.lang.startsWith('zh');
    const current={model:selected.model,scope};
    releaseView();
    if(potteryClosePreview().open({
      title:zh?'院落展罐':'Courtyard pottery',
      closeLabel:zh?'回到院落':'Back to courtyard',
      model:()=>buildHomePottery(selected.pottery),
      onClose:()=>{if(inspected===current)inspected=null;},
    }))inspected=current;
  };
  return {
    button,
    frame(nextScope:string|null, vessel:Exhibit|null, ready:boolean){
      scope=nextScope;
      if(inspected&&(inspected.scope!==scope||inspected.model!==vessel?.model))
        potteryClosePreview().close();
      offer=scope&&ready&&!inspected?vessel:null;
      button.hidden=!offer;
      const label=document.documentElement.lang.startsWith('zh')?'近看展罐':'Inspect displayed pot';
      if(button.textContent!==label)button.textContent=label;
    },
  };
}