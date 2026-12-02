import * as T from 'three';
import type {GroundWorld} from '../shared/physics/world.ts';

export interface SeatedPhotoSubjects {
  heads: [T.Vector3,T.Vector3];
  facing: [T.Vector3,T.Vector3];
  benches: T.Vector3[];
  knees?: T.Vector3[];
}
export const SEATED_PHOTO_HEAD_TURN=.63;

export function frameGroupPhoto(world:GroundWorld,visitor:T.Vector3,resident:T.Vector3,bystanders:T.Vector3[],aspect:number,rankForeground=true,seated?:SeatedPhotoSubjects) {
  const up=visitor.clone().add(resident).normalize();
  const across=resident.clone().sub(visitor).projectOnPlane(up).normalize();
  if(!across.lengthSq())return null;
  const forward=new T.Vector3().crossVectors(across,up).normalize();
  const heads=seated?.heads??[visitor,resident].map(feet=>feet.clone().addScaledVector(feet.clone().normalize(),1.35));
  const target=seated
    ? heads[0].clone().lerp(heads[1],.5).addScaledVector(up,-.43)
    : visitor.clone().add(resident).multiplyScalar(.5).addScaledVector(up,1.12);
  const camera=new T.PerspectiveCamera(43,aspect,.08,200);
  // A portrait viewport needs more room for two full seat edges than for the faces alone.
  const seatWidth=seated?.knees&&aspect<.8?.48:.60;
  const distance=seated
    ? Math.max(2.95,visitor.distanceTo(resident)/(seatWidth*Math.min(aspect,1.5))+.9)
    : Math.max(3.55,visitor.distanceTo(resident)/(.57*Math.min(aspect,1.5))+.75);
  const blockers=bystanders.map(feet=>{
    const up=feet.clone().normalize();
    return [feet.clone().addScaledVector(up,1),feet.clone().addScaledVector(up,1.55)];
  });
  const gates=seated&&rankForeground
    ? world.bodies.flatMap(body=>body.colliders.filter(collider=>collider.tag==='portal ring'))
    : [];
  camera.up.copy(up);
  let bestCamera:T.PerspectiveCamera|null=null,leastObstruction=Infinity;
  const yaws=seated?[0,.36,-.36,.18,-.18,.55,-.55,.78,-.78]:[0,.36,-.36,.18,-.18,.55,-.55];
  const lifts=gates.length?[.37,.87]:[.37];
  for(const lift of lifts)for(const framingScale of seated?[1,.82,1.18]:[1,.82])for(const yaw of yaws)for(const side of [1,-1]){
    const bearing=forward.clone().multiplyScalar(side).applyAxisAngle(up,yaw);
    camera.fov=43/framingScale; camera.updateProjectionMatrix();
    camera.position.copy(target).addScaledVector(bearing,distance*framingScale).addScaledVector(up,lift);
    camera.lookAt(target);camera.updateMatrixWorld(true);
    const faceOn=seated?Math.min(...seated.facing.map((facing,i)=>{
      const alignment=camera.position.clone().sub(heads[i]).projectOnPlane(up).normalize().dot(facing);
      const angle=Math.acos(T.MathUtils.clamp(alignment,-1,1));
      return Math.cos(Math.max(0,angle-SEATED_PHOTO_HEAD_TURN));
    })):1;
    if(faceOn<.53)continue;
    if(heads.some(head=>world.cameraDistance(head,camera.position,.08)+.04<head.distanceTo(camera.position)))continue;
    if(heads.some(head=>{
      const sightline=new T.Line3(camera.position,head);
      return blockers.some(body=>body.some(point=>sightline.closestPointToPoint(point,true,new T.Vector3()).distanceToSquared(point)<.6**2));
    }))continue;
    const screen=heads.map(head=>head.clone().project(camera));
    if(screen.some(p=>Math.abs(p.x)>.75||Math.abs(p.y)>.72||p.z>=1)||Math.abs(screen[0].x-screen[1].x)<.26)continue;
    if(seated?.benches.some(point=>{
      const p=point.clone().project(camera);
      return Math.abs(p.x)>.93||Math.abs(p.y)>.91||p.z>=1;
    }))continue;
    if(seated?.knees?.some(point=>{
      const p=point.clone().project(camera);
      return Math.abs(p.x)>.89||Math.abs(p.y)>.88||p.z>=1||
        world.cameraDistance(point,camera.position,.05)+.05<point.distanceTo(camera.position);
    }))continue;
    if(!rankForeground)return {camera,target};
    // Face rays alone miss pillars that cover shoulders or fill the foreground beside a face.
    const foregroundBlocked=(x:number,y:number,z:number,reach:number)=>{
      const end=new T.Vector3(x,y,z).unproject(camera).lerp(camera.position,1-reach);
      return world.cameraDistance(camera.position,end,.06)+.05<camera.position.distanceTo(end);
    };
    let obstruction=0;
    const depth=target.clone().project(camera).z;
    const nearestSubjectDepth=Math.min(screen[0].z,screen[1].z);
    for(const [,head] of blockers){
      const p=head.clone().project(camera);
      if(p.z<nearestSubjectDepth&&p.z>-1&&Math.abs(p.x)<1.5&&Math.abs(p.y)<1.2)obstruction+=18;
    }
    for(const {x,y,z} of screen){
      for(const dx of [-.13,0,.13]){
        if(foregroundBlocked(x+dx,y-.26,z,.95))obstruction+=3;
        if(foregroundBlocked(x+dx,y,z,.85))obstruction+=2;
      }
    }
    for(const x of [-.96,-.79,-.62,-.33,0,.33,.62,.79,.96])for(const y of [-.45,.05,.55]){
      if(foregroundBlocked(x,y,depth,.94))obstruction++;
    }
    // A gate can be behind both people and still merge its lit centre and
    // outline into a face. Project the aperture using the ring's collision axes.
    let gateOverlap=0;
    for(const gate of gates){
      const centre=gate.center.clone().project(camera);
      if(centre.z<=-1||centre.z>=1)continue;
      const axis=(x:number,y:number)=>new T.Vector3(x,y,0).applyQuaternion(gate.q)
        .add(gate.center).project(camera).sub(centre);
      const horizontal=axis(gate.half.x,0),vertical=axis(0,gate.half.y);
      const determinant=horizontal.x*vertical.y-horizontal.y*vertical.x;
      if(Math.abs(determinant)<.001)continue;
      for(const head of screen){
        if(head.z>=centre.z)continue;
        const x=head.x-centre.x,y=head.y-centre.y;
        const ringX=(x*vertical.y-y*vertical.x)/determinant;
        const ringY=(horizontal.x*y-horizontal.y*x)/determinant;
        const overlap=Math.max(0,1.2-Math.hypot(ringX,ringY));
        gateOverlap=Math.max(gateOverlap,overlap);
      }
    }
    if(obstruction===0&&gateOverlap===0&&Math.abs(yaw)<=.36&&faceOn>=.85)return {camera,target};
    // At face height the bright gate can draw as much attention as a bystander.
    const score=obstruction+gateOverlap*18+Math.abs(lift-.37)*2+Math.abs(yaw)*(seated?2:7)+Math.abs(1-framingScale)+(1-faceOn)*7;
    if(score<leastObstruction){bestCamera=camera.clone();leastObstruction=score;}
  }
  return bestCamera?{camera:bestCamera,target}:null;
}
