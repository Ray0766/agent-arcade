import type { NellPhotoCommand, NellPhotoView } from '../shared/paired-public-flight.ts';
import './nell-door-photo-controls.css';

type Choice = Exclude<NellPhotoCommand['move'], 'confirm'> | 'preview';
const choices: Record<Choice, readonly [string,string]> = {
  invite: ['邀同伴和门前双盆合影', 'Invite your partner to photograph the two pots'],
  accept: ['同意合影', 'Accept photo'], decline: ['谢绝', 'Decline'],
  close: ['取消合影', 'Cancel photo'], preview: ['给我们和双盆拍照', 'Frame our photo with the pots'],
};
const actions: Record<NellPhotoView['phase'], Choice[]> = {
  available:['invite'], outgoing:['close'], incoming:['accept','decline'], accepted:['preview','close'],
};

export class NellDoorPhotoControls {
  private root = document.createElement('section');
  private hint = document.createElement('span');
  private buttons = new Map<Choice,HTMLButtonElement>();
  private view?: NellPhotoView;
  private busy = false;

  constructor(host:HTMLElement, private act:(view:NellPhotoView, choice:Choice)=>Promise<void>) {
    this.root.id='nell-door-photo-controls';
    this.root.dataset.i18nVerbatim='';
    this.root.hidden=true;
    this.hint.setAttribute('role','status');
    this.root.append(this.hint);
    for(const move of Object.keys(choices) as Choice[]){
      const button=document.createElement('button');
      button.type='button';button.id='nell-door-photo-'+move;
      button.onclick=async()=>{
        const view=this.view;
        if(!view || this.busy || !actions[view.phase].includes(move))return;
        this.busy=true;
        try{await this.act(view,move);}finally{this.busy=false;}
      };
      this.buttons.set(move,button);
      this.root.append(button);
    }
    host.append(this.root);
  }

  frame(view:NellPhotoView|undefined) {
    this.view=view;
    this.root.hidden=!view;
    if(!view)return;
    const zh=document.documentElement.lang.startsWith('zh');
    const hint=view.phase==='outgoing' ? (zh?'等同伴答复…':'Waiting for your partner…') :
      view.phase==='incoming' ? (zh?'同伴想和你在双盆前合影。':'Your partner wants a photo by the pots.') : '';
    if(this.hint.textContent!==hint)this.hint.textContent=hint;
    this.hint.hidden=!hint;
    for(const [move,button] of this.buttons){
      const text=choices[move][zh?0:1];
      if(button.textContent!==text)button.textContent=text;
      button.hidden=!actions[view.phase].includes(move);button.disabled=this.busy;
    }
  }
}
