import { createPlanetMinimap } from './planet-minimap.ts';
import type { TownMeetingMapFrame } from './main-town-meeting-target.ts';

const panels = {
  board:'paired-public-flight',
  nell:'paired-nell-greenhouse',
  repair:'paired-quay-repair',
} satisfies Record<TownMeetingMapFrame['target'],string>;

export class MainTownMeetingMap {
  private readonly opener = document.createElement('button');
  private current: TownMeetingMapFrame | null = null;
  private openKey: string | null = null;
  private readonly map = createPlanetMinimap({
    meeting:{ onClose:()=>this.returnFocus() },
    onCourtyard:()=>false,
    onDock:()=>false,
  });

  constructor(private readonly restoreFocus:()=>void, private readonly prepare?:()=>void) {
    this.opener.id='main-town-meeting-map-open';
    this.opener.type='button';
    this.opener.setAttribute('aria-haspopup','dialog');
    this.opener.setAttribute('aria-controls','meeting-minimap-panel');
    this.opener.setAttribute('aria-expanded','false');
    this.opener.onclick=()=>{
      const value=this.current;
      if(!value||this.opener.hidden||document.querySelector('dialog[open]'))return;
      this.prepare?.();
      if(this.map.openMeeting?.()){
        this.openKey=value.key;
        this.opener.setAttribute('aria-expanded','true');
      }
    };
  }

  frame(value: TownMeetingMapFrame | null) {
    const host=value?document.getElementById(panels[value.target]):null;
    const next=host&&!host.hidden?value:null;
    const old=this.current;
    this.current=next;
    if(old?.key!==next?.key)this.map.frame(null);
    if(!next||!host){
      const focused=document.activeElement===this.opener;
      this.opener.remove();
      if(focused)this.restoreFocus();
      return;
    }
    if(this.opener.parentElement!==host)host.append(this.opener);
    this.opener.dataset.target=next.target;
    const label=document.documentElement.lang.startsWith('zh')?'在地图上看约定地点':'Show meeting point on map';
    if(this.opener.textContent!==label)this.opener.textContent=label;
    this.map.frame({
      terrain:next.terrain,player:next.player,bearing:next.bearing,
      dock:next.dock,canRouteToDock:false,meeting:{kind:next.target,point:next.point},
    });
  }

  private returnFocus() {
    const key=this.openKey;
    this.openKey=null;
    this.opener.setAttribute('aria-expanded','false');
    if(key&&key===this.current?.key&&this.opener.isConnected){
      this.opener.focus({preventScroll:true});
    }else this.restoreFocus();
  }
}
