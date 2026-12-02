import * as T from 'three';
import { fromLocal } from '../shared/planet-plan/sphere.ts';
import { objectHeight, objectRadius, type PlacedObject } from '../shared/planets.ts';
import type { GroundPose, GroundWorld } from '../shared/physics/world.ts';
import { canWalkTutorialConnector } from '../shared/tutorial-navigation.ts';
import { distance, type Vec3 } from '../shared/world.ts';
import { ART_PALETTE } from './art-profile.ts';
import { aimWaterStream, buildWateringCan, wateringCanMouth } from './watering-tool.ts';

type ModelLookup = (id: string) => T.Object3D | undefined;
export type ResidentWateringPlan = { pot: PlacedObject; model: T.Object3D; approach: Vec3 };

export function wateringSoil({pot,model}: ResidentWateringPlan) {
  // Use the same soil height as the visitor's watering action.
  return model.localToWorld(new T.Vector3(0, objectHeight(pot) * .42 * .9, 0));
}

/** A bounded local search. Every chosen approach is swept before a resident sets out. */
export function planResidentWatering(world: GroundWorld, feet: GroundPose, pots: readonly PlacedObject[], getModel: ModelLookup) {
  if (!pots.length || !feet.grounded || world.blocked(feet)) return null;
  const nearby = pots.map(pot => ({pot, metres:distance(feet.position,pot.position,world.baseRadius)}))
    .filter(({metres}) => metres <= 5.5).sort((a,b) => a.metres-b.metres).slice(0,3);
  for (const {pot} of nearby) {
    const model=getModel(pot.id);
    if (!model?.parent || !model.visible) continue;
    const reach=Math.max(1.02,objectRadius(pot)+.52);
    const spots=Array.from({length:8},(_,i)=>fromLocal(pot.position,[Math.cos(i*Math.PI/4)*reach,Math.sin(i*Math.PI/4)*reach],world.baseRadius));
    spots.sort((a,b)=>distance(feet.position,a,world.baseRadius)-distance(feet.position,b,world.baseRadius));
    for (const approach of spots) {
      const pose=world.pose(approach), plan={pot,model,approach};
      if (!pose.grounded || world.blocked(pose) || !clearPour(world,pose,plan)) continue;
      if (canWalkTutorialConnector(world,feet.position,approach)) return plan;
    }
  }
  return null;
}

export function clearPour(world: GroundWorld, pose: GroundPose, plan: ResidentWateringPlan) {
  const eye=new T.Vector3(...pose.position).multiplyScalar(pose.radius+.9);
  // Test above the pot, as visitor watering does. The pot's own collision
  // proxy would otherwise intercept the ray aimed inside its soil.
  const target=new T.Vector3(...plan.pot.position).multiplyScalar(world.radius(plan.pot.position)+.72);
  return world.cameraDistance(eye,target,.06)+.05>=eye.distanceTo(target);
}

export class ResidentWateringTool {
  private readonly arm:T.Object3D;
  private readonly elbow:T.Object3D;
  private readonly can=buildWateringCan((parent,shape,color,position,size)=>{
    const geometry=shape==='box'?new T.BoxGeometry(1,1,1)
      :shape==='sphere'?new T.SphereGeometry(.5,10,6):new T.CylinderGeometry(.5,.5,1,8);
    const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({color}));
    mesh.position.set(...position);mesh.scale.set(...size);parent.add(mesh);
    return mesh;
  }, {body:ART_PALETTE.cream,spout:ART_PALETTE.gold});
  private readonly stream=new T.Mesh(new T.CylinderGeometry(.5,.5,1,8),new T.MeshBasicMaterial({color:'#b8ebe7'}));
  private readonly wristRotation=new T.Quaternion();
  private readonly canPitch=new T.Quaternion();
  private readonly pitchAxis=new T.Vector3(1,0,0);
  endpoints: { start:number[]; end:number[] } | null=null;

  constructor(scene:T.Scene, root:T.Object3D) {
    this.arm=root.getObjectByName('upper-1')!;
    this.elbow=root.getObjectByName('elbow-1')!;
    this.can.name='resident-watering-can';
    this.can.position.set(0,-.22,.014);
    this.stream.name='resident-watering-stream';
    this.elbow.add(this.can);
    scene.add(this.stream);
    this.hide();
  }

  draw(elapsed:number, end:T.Vector3) {
    const {arm,elbow}=this;
    const lift=T.MathUtils.smoothstep(elapsed,0,.48)*(1-T.MathUtils.smoothstep(elapsed,2.1,2.65));
    // Leave room between the coat and the grip without moving the hand off its joint.
    arm.rotation.x=T.MathUtils.lerp(arm.rotation.x,-1.03,lift);
    arm.rotation.z=T.MathUtils.lerp(arm.rotation.z,-.64,lift);
    elbow.rotation.x=T.MathUtils.lerp(elbow.rotation.x,-.36,lift);
    elbow.rotation.z=T.MathUtils.lerp(elbow.rotation.z,-.10,lift);
    // Cancel the forearm's pitch and roll around the grip; tip the spout separately.
    this.wristRotation.copy(arm.quaternion).multiply(elbow.quaternion);
    this.canPitch.setFromAxisAngle(this.pitchAxis,.12+.50*lift);
    this.can.quaternion.copy(this.wristRotation).invert().multiply(this.canPitch);
    this.can.visible=true;
    const mouth=wateringCanMouth(this.can);
    this.stream.visible=elapsed>=.48&&elapsed<2.1;
    if(this.stream.visible) aimWaterStream(this.stream,mouth,end,.046);
    this.endpoints=this.stream.visible?{start:mouth.toArray(),end:end.toArray()}:null;
  }

  hide() {
    this.can.visible=this.stream.visible=false;
    this.endpoints=null;
  }

  dispose() {
    this.can.removeFromParent();this.stream.removeFromParent();
    this.can.traverse(node=>{if(node instanceof T.Mesh){node.geometry.dispose();node.material.dispose();}});
    this.stream.geometry.dispose();this.stream.material.dispose();
  }
}
