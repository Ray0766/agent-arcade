import * as T from 'three';
import { fromLocal } from '../shared/planet-plan/sphere.ts';
import { objectHeight, objectRadius, type PlacedObject } from '../shared/planets.ts';
import type { GroundPose, GroundWorld } from '../shared/physics/world.ts';
import { canWalkTutorialConnector, projectTutorialRoute } from '../shared/tutorial-navigation.ts';
import { distance, type Vec3 } from '../shared/world.ts';
import { ART_PALETTE } from './art-profile.ts';
import { aimWaterStream, buildWateringCan, wateringCanMouth } from './watering-tool.ts';

type ModelLookup = (id: string) => T.Object3D | undefined;
export type ResidentWateringPlan = { pot: PlacedObject; model: T.Object3D; approach: Vec3; bend?: Vec3 };

export function wateringSoil({pot,model}: ResidentWateringPlan) {
  // Use the same soil height as the visitor's watering action.
  return model.localToWorld(new T.Vector3(0, objectHeight(pot) * .42 * .9, 0));
}

/** A bounded local search. Every chosen approach is swept before a resident sets out. */
export function planResidentWatering(world: GroundWorld, feet: GroundPose, pots: readonly PlacedObject[], getModel: ModelLookup,
  avoid: readonly Vec3[] = []) {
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
      if (wateringConnector(world, feet.position, approach, avoid)) return plan;
      if (!avoid.length) continue;
      const middle = new T.Vector3(...feet.position).add(new T.Vector3(...approach)).normalize();
      const lateral = new T.Vector3(...feet.position).cross(new T.Vector3(...approach)).normalize();
      for (const offset of [.85, -.85, 1.3, -1.3]) {
        const bend = middle.clone().addScaledVector(lateral, offset / world.baseRadius).normalize().toArray() as Vec3;
        if (wateringConnector(world, feet.position, bend, avoid) && wateringConnector(world, bend, approach, avoid)) {
          return { ...plan, bend };
        }
      }
    }
  }
  return null;
}

function wateringConnector(world: GroundWorld, from: Vec3, to: Vec3, avoid: readonly Vec3[]) {
  return avoid.every(position => (projectTutorialRoute([from,to], position, world.baseRadius)?.distance ?? Infinity) >= .7) &&
    canWalkTutorialConnector(world,from,to);
}

export function clearPour(world: GroundWorld, pose: GroundPose, plan: ResidentWateringPlan) {
  const eye=new T.Vector3(...pose.position).multiplyScalar(pose.radius+.9);
  // Test above the pot, as visitor watering does. The pot's own collision
  // proxy would otherwise intercept the ray aimed inside its soil.
  const target=new T.Vector3(...plan.pot.position).multiplyScalar(world.radius(plan.pot.position)+.72);
  return world.cameraDistance(eye,target,.06)+.05>=eye.distanceTo(target);
}

/** Local markers and soil tint for the assigned resident pot. */
export class CooperativeWateringMarkers {
  private readonly labels: T.Sprite[] = [];
  private wet?: T.Mesh<T.CircleGeometry, T.MeshStandardMaterial>;

  constructor(private readonly scene: T.Scene, resident: ResidentWateringPlan, visitor: ResidentWateringPlan,
    residentLabel: string, visitorLabel: string) {
    this.addLabel(resident, residentLabel, '#315b4a');
    this.addLabel(visitor, visitorLabel, '#73502d');
  }

  private addLabel(plan: ResidentWateringPlan, title: string, color: string) {
    const canvas = document.createElement('canvas');
    canvas.width = 352; canvas.height = 96;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.roundRect(4, 4, 344, 68, 18); ctx.fill();
    ctx.beginPath(); ctx.moveTo(156, 71); ctx.lineTo(176, 91); ctx.lineTo(196, 71); ctx.fill();
    ctx.fillStyle = '#fff5de'; ctx.font = '600 31px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(title, 176, 37, 308);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    const label = new T.Sprite(new T.SpriteMaterial({ map, transparent: true, alphaTest: .08, toneMapped: false }));
    label.position.copy(wateringSoil(plan)).addScaledVector(new T.Vector3(...plan.pot.position), .65);
    label.scale.set(.84, .23, 1);
    label.name = 'cooperative-watering-label';
    this.labels.push(label);
    this.scene.add(label);
  }

  showWetSoil(plan: ResidentWateringPlan) {
    this.wet = new T.Mesh(new T.CircleGeometry(objectRadius(plan.pot) * .735, 24).rotateX(-Math.PI / 2),
      new T.MeshStandardMaterial({ color: '#392b26', roughness: .32 }));
    this.wet.position.copy(wateringSoil(plan)).addScaledVector(new T.Vector3(...plan.pot.position), .008);
    plan.model.getWorldQuaternion(this.wet.quaternion);
    this.wet.name = 'cooperative-resident-wet-soil';
    this.scene.add(this.wet);
  }

  showLabels(visible: boolean) {
    for (const label of this.labels) label.visible = visible;
  }

  dispose() {
    for (const label of this.labels) {
      label.removeFromParent();
      label.material.map?.dispose();
      label.material.dispose();
    }
    this.wet?.removeFromParent();
    this.wet?.geometry.dispose();
    this.wet?.material.dispose();
  }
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
