import * as T from 'three';
import { placedTransform } from '../assets/claude-geometry/blueprint/placement.ts';
import { partTransform, pivotOf } from '../shared/blueprint-model.ts';
import { structureFit } from '../shared/blueprints.ts';
import { samplePublicVillage } from '../shared/sample-public-village.ts';
import { fieldOf } from '../shared/terrain.ts';
import { ART_PALETTE as ink } from './art-profile.ts';
import { paintAdaFlowerBasket } from './ada-flower-basket-art.ts';
import type { courier } from './character.ts';
import type { TownResidents } from './town-residents.ts';

type Phase='preview'|'raising'|'mounted';
type Frame={phase:Phase;radius:number;time:number;reduced:boolean;ada:TownResidents|null;player:ReturnType<typeof courier>};

function fasciaTexture() {
  const canvas=document.createElement('canvas');
  canvas.width=1024; canvas.height=224;
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle='#365448'; ctx.fillRect(0,0,1024,224);
  ctx.strokeStyle='#d6ba84';ctx.lineWidth=5;ctx.strokeRect(10,10,1004,204);
  ctx.fillStyle='#f5e6c9';ctx.beginPath();ctx.ellipse(143,112,106,84,0,0,Math.PI*2);ctx.fill();
  ctx.save();ctx.translate(-6,32);ctx.scale(.58,.58);paintAdaFlowerBasket(ctx);ctx.restore();
  ctx.fillStyle='#f9eccf';ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.font='bold 132px "Microsoft YaHei", sans-serif';ctx.fillText('艾达商铺',626,114,674);
  const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;return texture;
}

// The outer posts of the three real shopfront bays carry the new crossboard.
function storefront(radius:number) {
  const village=samplePublicVillage(radius),shop=village.objects.find(o=>o.id==='town-market-e-1');
  const parts=shop?.blueprintHash && village.blueprints[shop.blueprintHash];
  if(!shop||!parts)return null;
  const pivot=pivotOf(parts),fronts=parts.filter(p=>p.part==='wall.shopfront').map(p=>partTransform(p,pivot));
  if(!fronts.length)return null;
  const fit=structureFit(parts,shop.position,shop.rotation,fieldOf(village.environment,radius));
  const tx=placedTransform({dir:shop.position,yaw:shop.rotation},fit);
  const local=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),fronts[0].yaw);
  const rotation=new T.Quaternion(...tx.quaternion);
  const center=new T.Vector3();
  for(const front of fronts)center.add(new T.Vector3(...front.position));
  center.divideScalar(fronts.length).add(new T.Vector3(0,2.18,.91).applyQuaternion(local));
  return {position:center.applyQuaternion(rotation).add(new T.Vector3(...tx.position)),rotation:rotation.multiply(local)};
}

function buildSign() {
  const root=new T.Group(),board=new T.Group(),fixtures=new T.Group();
  root.name='ada-shop-fascia';root.add(board,fixtures);
  const wood=new T.MeshStandardMaterial({color:ink.wood,roughness:.92});
  const brass=new T.MeshStandardMaterial({color:ink.gold,roughness:.7});
  const texture=fasciaTexture(),face=new T.MeshBasicMaterial({map:texture});
  const plank=new T.Mesh(new T.BoxGeometry(2.82,.63,.095),wood);board.add(plank);
  const graphic=new T.Mesh(new T.PlaneGeometry(2.74,.56),face);graphic.position.z=.049;board.add(graphic);
  const reverse=graphic.clone();reverse.position.z=-.049;reverse.rotation.y=Math.PI;board.add(reverse);
  const peg=new T.BoxGeometry(.07,.16,.25);
  for(const x of [-1.38,1.38]){
    const hook=new T.Mesh(peg,brass);hook.position.set(x,.25,-.12);fixtures.add(hook);
  }
  const cord=new T.Mesh(new T.CylinderGeometry(.014,.014,1,5),brass);root.add(cord);
  return {root,board,fixtures,cord,dispose(){
    root.removeFromParent();for(const geo of [plank.geometry,graphic.geometry,peg,cord.geometry])geo.dispose();
    texture.dispose();wood.dispose();brass.dispose();face.dispose();
  }};
}

/** A local visual consumer. Confirmation and access stay with the post interaction. */
export class AdaShopSign {
  private art:ReturnType<typeof buildSign>|null=null;
  private mount:ReturnType<typeof storefront>=null;
  private radius=0;
  private phase:Phase|null=null;
  private start=0;
  private resident:TownResidents|null=null;
  private grip=new T.Vector3();
  private takeoff=new T.Vector3();
  private takeoffRotation=new T.Quaternion();
  private scene:T.Scene;
  constructor(scene:T.Scene){this.scene=scene;}
  frame(frame:Frame|null) {
    if(this.resident && (this.resident!==frame?.ada || frame?.phase!=='preview')) {
      this.resident.holdShopSign(false,this.grip);this.resident=null;
    }
    if(!frame){if(this.art)this.art.root.visible=false;this.phase=null;return;}
    if(this.radius!==frame.radius){this.radius=frame.radius;this.mount=storefront(frame.radius);}
    const mount=this.mount;if(!mount)return;
    if(!this.art){this.art=buildSign();this.scene.add(this.art.root);}
    const {root,board,fixtures,cord}=this.art;
    root.visible=true;fixtures.position.copy(mount.position);fixtures.quaternion.copy(mount.rotation);
    fixtures.visible=frame.phase!=='preview';cord.visible=false;
    if(frame.phase==='raising'&&this.phase!=='raising'){
      this.start=frame.time;
      this.takeoff.copy(this.phase==='preview'?board.position:mount.position);
      this.takeoffRotation.copy(this.phase==='preview'?board.quaternion:mount.rotation);
    }
    this.phase=frame.phase;root.userData.phase=frame.phase;
    if(frame.phase==='preview'){
      this.resident=frame.ada;
      if(!frame.ada?.holdShopSign(true,this.grip)){root.visible=false;return;}
      const up=mount.position.clone().normalize();
      const towards=frame.player.root.position.clone().sub(this.grip).projectOnPlane(up);
      if(towards.lengthSq()<.001)towards.set(0,0,1).applyQuaternion(mount.rotation);
      towards.normalize();const right=new T.Vector3().crossVectors(up,towards).normalize();
      board.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(right,up,towards));
      board.rotateZ(.035);
      // Ada steadies the top edge near one end; the plank hangs below her wrists.
      board.position.copy(this.grip).addScaledVector(right,1.10).addScaledVector(up,-.19);
      return;
    }
    board.position.copy(mount.position);board.quaternion.copy(mount.rotation);
    if(frame.phase==='raising'){
      const t=frame.reduced?1:T.MathUtils.smoothstep(frame.time-this.start,0,.8);
      board.position.lerpVectors(this.takeoff,mount.position,t);
      board.quaternion.slerpQuaternions(this.takeoffRotation,mount.rotation,t);
      const shoulder=frame.player.root.getObjectByName('courier-right-shoulder');
      const elbow=shoulder?.getObjectByName('courier-forearm');
      if(shoulder&&elbow){
        shoulder.rotation.x=-1.24+.36*t;elbow.rotation.x=-.67-.20*t;
        const hand=elbow.localToWorld(new T.Vector3(0,-.226,.014));
        const end=board.localToWorld(new T.Vector3(1.32,.22,0));
        const delta=end.clone().sub(hand);
        cord.visible=delta.lengthSq()>.001;cord.scale.y=delta.length();
        cord.position.copy(hand).lerp(end,.5);cord.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize());
      }
    }
  }
  dispose(){this.frame(null);this.art?.dispose();this.art=null;}
}
