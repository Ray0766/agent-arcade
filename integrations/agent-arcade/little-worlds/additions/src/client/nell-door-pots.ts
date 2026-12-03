import * as T from 'three';
import { handleFor } from '../assets/claude-geometry/core/dispose.ts';
import type { NellFlower } from '../shared/nell-seedlings.ts';
import type { NellSide, PairedNellView } from '../shared/paired-nell.ts';
import type { GroundWorld } from '../shared/physics/world.ts';
import { MAIN_PLANET_LEDGER } from '../shared/planet-plan/main-planet.ts';
import type { NellBenchActors } from './paired-nell-greenhouse-art.ts';
import { nellSeedlingPot, nellSeedlingShoot, paintNellSeedlingSoil } from './nell-seedling-art.ts';

type Sides<V> = Record<NellSide,V>;
export type NellDoorDisplay = Sides<NellFlower>;
export type NellDoorRound = PairedNellView & {placement?: Sides<boolean>};
const sides = ['left','right'] as const;
const transferMs = 1450;

function floweringPot() {
  const {root,soilMaterial,surface} = nellSeedlingPot();
  paintNellSeedlingSoil(soilMaterial,true);
  soilMaterial.roughness = .49;
  const shoots = {coral:nellSeedlingShoot('coral',.70),gold:nellSeedlingShoot('gold',.70)};
  for (const shoot of Object.values(shoots)) { shoot.position.copy(surface.position); root.add(shoot); }
  root.visible = false;
  return {root,shoots};
}

// The existing glasshouse door path runs from the threshold to the street.
// These two footprints sit outside its one-metre paving.
function doorEnds(world:GroundWorld) {
  const path = MAIN_PLANET_LEDGER.doorPaths.find(p=>p.lot==='glasshouse');
  if (!path || world.planetId!=='hub') return null;
  const door = new T.Vector3(...path.from);
  const outward = new T.Vector3(...path.to).projectOnPlane(door).normalize();
  const left = outward.clone().cross(door).normalize();
  function at(side:NellSide) {
    const up = door.clone().multiplyScalar(world.baseRadius).addScaledVector(outward,.40)
      .addScaledVector(left,side==='left'?2.15:-1.15).normalize();
    return up.multiplyScalar(world.radius(up.toArray())+.008);
  }
  return {left:at('left'),right:at('right')};
}

function grip(actor:NonNullable<NellBenchActors[NellSide]>, blend:number, releases:(()=>void)[]) {
  const palms:T.Vector3[] = [];
  for (const hand of sides) {
    const arm = actor.head.parent?.getObjectByName('courier-'+hand+'-shoulder');
    const forearm = arm?.getObjectByName('courier-forearm');
    if (!arm || !forearm) continue;
    const before = arm.rotation.clone(), elbowBefore = forearm.rotation.clone();
    arm.rotation.x += (-1.02-arm.rotation.x)*blend;
    arm.rotation.z += ((hand==='left'?.26:-.26)-arm.rotation.z)*blend;
    forearm.rotation.x += (-.79-forearm.rotation.x)*blend;
    const pose = arm.rotation.clone(), elbow = forearm.rotation.clone();
    releases.push(()=>{
      if (arm.rotation.equals(pose)) arm.rotation.copy(before);
      if (forearm.rotation.equals(elbow)) forearm.rotation.copy(elbowBefore);
    });
    palms.push(forearm.localToWorld(new T.Vector3(0,-.22,.014)));
  }
  return palms.length===2 ? palms[0].lerp(palms[1],.5) : null;
}

export class NellDoorPots {
  readonly root = new T.Group();
  private readonly pots = {left:floweringPot(),right:floweringPot()};
  private readonly art = handleFor(this.root);
  private readonly ends: ReturnType<typeof doorEnds>;
  private readonly releaseArms:(()=>void)[] = [];
  private readonly transfer: Partial<Sides<{start:T.Vector3;began:number}>> = {};
  private previous?: {round:string;placed:Sides<boolean>};
  constructor(parent:T.Object3D,world:GroundWorld) {
    this.ends = doorEnds(world);
    this.root.name='nell-glasshouse-door-pots';
    for (const side of sides) {
      this.pots[side].root.name='nell-door-'+side;
      this.root.add(this.pots[side].root);
    }
    parent.add(this.root);
  }

  frame(view:NellDoorRound|null, display:NellDoorDisplay|null, actors:NellBenchActors,
        starts:readonly T.Vector3[]|null, reduced:boolean, now:number) {
    this.restoreArms();
    const placed=view?.phase==='done'?view.placement:undefined;
    const partial=!!(placed?.left || placed?.right);
    this.root.visible=!!this.ends && (partial || !!display);
    for (const [i,side] of sides.entries()) {
      const pot=this.pots[side];
      const color=partial ? (placed?.[side]?view?.[side].color:null) : display?.[side];
      pot.root.visible=!!color;
      const continuing=!!view && this.previous?.round===view.id;
      if (!continuing || !placed?.[side] || reduced) delete this.transfer[side];
      else if (this.previous && !this.previous.placed[side] && starts?.[i] && actors[side]) {
        this.transfer[side]={start:starts[i].clone(),began:now};
      }
      if (!color || !this.ends) continue;
      pot.shoots.coral.visible=color==='coral';
      pot.shoots.gold.visible=color==='gold';
      const end=this.ends[side], pos=end.clone(), up=end.clone().normalize();
      const moving=this.transfer[side], actor=actors[side];
      if (moving && actor) {
        const t=Math.min(1,Math.max(0,(now-moving.began)/transferMs));
        const blend=Math.min(1,t/.16,(1-t)/.18);
        const hands=grip(actor,blend,this.releaseArms);
        if (hands) {
          hands.addScaledVector(up,-.10);
          if (t<.27) pos.lerpVectors(moving.start,hands,T.MathUtils.smoothstep(t,0,.27));
          else pos.lerpVectors(hands,end,T.MathUtils.smoothstep(t,.58,1));
        }
        if (t>=1) delete this.transfer[side];
      } else delete this.transfer[side];
      pot.root.position.copy(this.root.worldToLocal(pos));
      pot.root.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),up)
        .premultiply(this.root.getWorldQuaternion(new T.Quaternion()).invert());
    }
    this.previous=view?{round:view.id,placed:{left:!!placed?.left,right:!!placed?.right}}:undefined;
  }
  private restoreArms() { for (const release of this.releaseArms) release(); this.releaseArms.length=0; }
  dispose() { this.restoreArms(); this.art.dispose(); }
}
