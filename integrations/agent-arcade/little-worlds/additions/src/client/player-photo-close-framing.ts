import * as T from 'three';
import type { GroundWorld } from '../shared/physics/world.ts';
import type { Vec3 } from '../shared/world.ts';

/** Virtual staging for the portrait only. The scene and movement state are read-only here. */
export function frameClosePlayerPhoto(world:GroundWorld, first:T.Vector3, second:T.Vector3,
  bystanders:readonly T.Vector3[], aspect:number) {
  const feet=[first,second] as const;
  const initialGap=first.distanceTo(second);
  if(initialGap<.56)return null;
  const up=first.clone().add(second).normalize();
  const across=second.clone().sub(first).projectOnPlane(up).normalize();
  const forward=new T.Vector3().crossVectors(across,up);
  const lift=(foot:T.Vector3,h:number)=>foot.clone().addScaledVector(foot.clone().normalize(),h);
  const clear=(a:T.Vector3,b:T.Vector3,radius:number)=>
    world.cameraDistance(a,b,radius)+.025>=a.distanceTo(b);
  const blockers=bystanders.flatMap(foot=>[lift(foot,1),lift(foot,1.5)]);
  const inward=Math.min(.74,Math.max(0,(initialGap-.96)/2));
  const camera=new T.PerspectiveCamera(38,aspect,.08,200);
  camera.up.copy(up);
  let best:{camera:T.PerspectiveCamera;target:T.Vector3;feet:T.Vector3[]}|null=null, bestScore=Infinity;
  for(const move of [inward,inward*.65,0]){
    if(!move&&inward===0&&best)break;
    const staged=feet.map((foot,i)=>{
      if(!move)return foot.clone();
      const position=foot.clone().lerp(feet[1-i],move/initialGap).normalize().toArray() as Vec3;
      const pose=world.pose(position);
      const support=world.support(position,foot.length()+.22);
      if(Math.abs(support.radius-foot.length())>.22||world.blocked({...pose,radius:support.radius}))return null;
      const renderFoot=new T.Vector3(...position).multiplyScalar(support.radius+.02);
      return clear(lift(foot,.7),lift(renderFoot,.7),.14)?renderFoot:null;
    });
    if(!staged.every((foot):foot is T.Vector3=>!!foot))continue;
    const heads=staged.map(foot=>lift(foot,1.36));
    const target=staged[0].clone().add(staged[1]).multiplyScalar(.5).addScaledVector(up,1.19);
    const middle=staged[0].clone().add(staged[1]).multiplyScalar(.5);
    if(bystanders.some(person=>staged.some(foot=>foot.distanceTo(person)<.62)))continue;
    for(const side of [1,-1])for(const yaw of [0,.32,-.32,.58,-.58,.78,-.78])for(const distance of [2.25,2.65,3.1,3.65,4.3]){
      const bearing=forward.clone().multiplyScalar(side).applyAxisAngle(up,yaw);
      camera.position.copy(target).addScaledVector(bearing,distance).addScaledVector(up,.17);
      camera.lookAt(target);camera.updateMatrixWorld(true);
      const right=new T.Vector3(1,0,0).applyQuaternion(camera.quaternion);
      const p=heads.map(head=>head.clone().project(camera));
      const spread=Math.abs(p[0].x-p[1].x);
      if(spread<.42||spread>1.26||p.some(v=>Math.abs(v.x)>.67||v.y<-.08||v.y>.50||v.z>=1))continue;
      const crowns=staged.map(foot=>lift(foot,1.69).project(camera));
      const chests=staged.map(foot=>lift(foot,.91).project(camera));
      if(crowns.some(v=>v.y>.83)||chests.some(v=>v.y<-.91))continue;
      const shoulders=staged.flatMap(foot=>[-.31,.31].map(x=>lift(foot,1.07).addScaledVector(right,x)));
      if(shoulders.some(shoulder=>Math.abs(shoulder.clone().project(camera).x)>.93))continue;
      if([...heads,...shoulders].some(point=>!clear(camera.position,point,.064)))continue;
      if(!clear(lift(middle,1.24),camera.position,.1))continue;
      if(heads.some(head=>{
        const sightline=new T.Line3(camera.position,head);
        return blockers.some(point=>sightline.closestPointToPoint(point,true,new T.Vector3()).distanceToSquared(point)<.44**2);
      }))continue;
      const top=(crowns[0].y+crowns[1].y)/2;
      const scale=((crowns[0].y-p[0].y)+(crowns[1].y-p[1].y))/2;
      const score=Math.abs(spread-.90)*2+Math.abs(top-.68)*1.3+Math.abs(scale-.35)*3
        +Math.abs(p[0].y-p[1].y)*2+Math.abs(yaw)*.35+(inward-move)*.35;
      if(score<bestScore){bestScore=score;best={camera:camera.clone(),target,feet:staged};}
    }
  }
  return best;
}
