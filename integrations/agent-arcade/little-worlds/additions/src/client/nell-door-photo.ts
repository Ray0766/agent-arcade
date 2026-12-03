import * as T from 'three';
import type { GroundWorld } from '../shared/physics/world.ts';
import type { Vec3 } from '../shared/world.ts';
import type { PhotoView } from './photo-mode.ts';
import { surfaceOrientation } from './terrain.ts';

type Pair = readonly [T.Object3D,T.Object3D];
const at = (root:T.Object3D) => root.getWorldPosition(new T.Vector3());
const above = (point:T.Vector3,height:number) => point.clone().addScaledVector(point.clone().normalize(),height);

/** Use the street-facing side of the existing display. Only the two courier
 * render poses are borrowed during a draw; their simulation and the pots stay put. */
export function nellDoorPhotoView(world:GroundWorld,scene:T.Scene,actors:Pair,pots:Pair,width:number,height:number):PhotoView|null {
  if (world.planetId!=='hub' || !(width>0 && height>0) || actors[0]===actors[1] || pots[0]===pots[1]) return null;
  if (pots.some(p=>!p.visible || !p.parent?.visible) || actors.some(a=>!a.parent || !a.getObjectByName('courier-head'))) return null;
  const bases=pots.map(at), middle=bases[0].clone().lerp(bases[1],.5), up=middle.clone().normalize();
  const across=bases[1].clone().sub(bases[0]).projectOnPlane(up).normalize();
  const street=across.clone().cross(up).normalize();
  const target=above(middle,.87);
  const headNodes=actors.map(a=>a.getObjectByName('courier-head')!);
  const headHeights=actors.map((a,i)=>a.worldToLocal(at(headNodes[i])).y);
  const people:T.Vector3[]=[];
  scene.traverseVisible(node=>{
    if(node.name!=='courier-head' || headNodes.includes(node))return;
    const point=at(node);
    if(point.distanceToSquared(middle)<81)people.push(point);
  });
  const aspect=width/height;
  // Keep the horizontal field on tall screens without moving through the shops.
  const fov=T.MathUtils.radToDeg(2*Math.atan(Math.tan(T.MathUtils.degToRad(23))*Math.max(1,1.24/aspect)));
  const candidates:{camera:T.PerspectiveCamera;score:number;feet:T.Vector3[];subjects:T.Vector3[]}[]=[];
  function standing(offset:number,forward:number){
    const point=middle.clone().addScaledVector(across,offset).addScaledVector(street,forward);
    const p=point.normalize().toArray() as Vec3,pose=world.pose(p);
    pose.radius=world.support(p,world.radius(p)+.35).radius;
    return world.blocked(pose)?null:point.multiplyScalar(pose.radius+.02);
  }
  // A ray to a face catches a foreground obstacle, but misses a face or an arm
  // immediately behind it. Compare both silhouettes in the camera plane too.
  for (const shift of [0,.35,-.35]) for (const row of [.70,1.35,1.85]) {
    const l=standing(shift-.56,row),r=standing(shift+.56,row);
    if(!l||!r)continue;
    const feet=[l,r], faces=feet.map((p,i)=>above(p,headHeights[i]));
    const subjects=[...faces,...bases.map(p=>above(p,.32)),...bases.map(p=>above(p,.15))];
    const bounds=[...subjects,...faces.map(p=>above(p,.32)),...feet,...bases];
    for (const yaw of [0,-.26,.26,-.5,.5,-.75,.75]) {
      const bearing=street.clone().applyAxisAngle(up,yaw);
      for (const lift of [.70,1.2,1.72]) for (const distance of [3.10,3.75,4.55,5.5]) {
        const camera=new T.PerspectiveCamera(fov,aspect,.08,200);
        camera.up.copy(up);camera.position.copy(target).addScaledVector(bearing,distance).addScaledVector(up,lift);
        camera.lookAt(target);camera.updateMatrixWorld(true);
        const projected=bounds.map(p=>p.clone().project(camera));
        if (projected.some(p=>Math.abs(p.x)>.90 || Math.abs(p.y)>.86 || p.z>=1 || p.z<=-1)) continue;
        const [a,b,left,right]=projected;
        if (Math.abs(a.x-b.x)<.19 || Math.min(...[left,right].flatMap(p=>[a,b].map(h=>Math.abs(p.x-h.x))))<.14) continue;
        const span=Math.max(...projected.map(p=>p.x))-Math.min(...projected.map(p=>p.x));
        let score=Math.abs(span-1.54)+Math.abs(yaw)*.12+Math.abs(lift-.85)*.09+Math.abs(row-.81)*.12+Math.abs(shift)*.13;
        for(const head of people){
          const q=head.clone().project(camera);
          if(q.z<=-1 || q.z>=1 || Math.abs(q.x)>1.25 || Math.abs(q.y)>1.35)continue;
          for(const [i,h] of [a,b].entries()){
            const knee=projected[8+i];
            const size=Math.max(.08,(h.y-knee.y)/headHeights[i]);
            // All clearances are in projected metres at this courier's scale.
            const dx=Math.abs(q.x-h.x)*aspect/size,dy=(q.y-h.y)/size;
            if(dy<.86 && dy> -1.58)score+=Math.max(0,1.03-dx)*16;
          }
          for(const pot of [left,right]){
            if(q.y>=pot.y-.10 && q.y<pot.y+1)score+=Math.max(0,.18-Math.abs(q.x-pot.x))*4;
          }
        }
        candidates.push({camera,score,feet,subjects});
      }
    }
  }
  if (!candidates.length) return null;
  // Town scenery includes merged visual geometry (roofs, hedge and lamp posts)
  // beyond the movement colliders. Ray-test it once when selecting the view.
  const excluded=new Set<T.Object3D>([...actors,...pots]);
  const meshes:T.Mesh[]=[];
  function collect(node:T.Object3D) {
    if (!node.visible || excluded.has(node)) return;
    if (node instanceof T.Mesh) {
      const materials=Array.isArray(node.material)?node.material:[node.material];
      if (materials.some(m=>m.visible && m.depthWrite && (!m.transparent || m.opacity>.65))) meshes.push(node);
    }
    for (const child of node.children) collect(child);
  }
  scene.updateMatrixWorld(true);
  collect(scene);
  const ray=new T.Raycaster();
  const choice=candidates.sort((a,b)=>a.score-b.score).find(({camera,subjects})=>subjects.every(point=>{
    const direction=point.clone().sub(camera.position),length=direction.length();
    if (world.cameraDistance(camera.position,point,.025)+.04<length) return false;
    ray.set(camera.position,direction.divideScalar(length));ray.near=.08;ray.far=length-.035;
    return ray.intersectObjects(meshes,false).length===0;
  }));
  if (!choice) return null;
  const {feet}=choice;
  const rings=actors.flatMap(actor=>{
    const ring=actor.parent?.getObjectByName('player-presence-ring');
    return ring && ring.parent===actor.parent ? [ring] : [];
  });
  let restore:(()=>void)|undefined;
  return {scene,camera:choice.camera,target,fixedAngle:true,fixedLabel:'温室门前的双盆合影',
    prepare(camera) {
      const prior=actors.map(a=>({position:a.position.clone(),rotation:a.quaternion.clone(),visible:a.visible}));
      const ringVisibility=rings.map(r=>r.visible);
      restore=()=>{
        actors.forEach((a,i)=>{a.position.copy(prior[i].position);a.quaternion.copy(prior[i].rotation);a.visible=prior[i].visible;a.updateMatrixWorld(true);});
        rings.forEach((r,i)=>{r.visible=ringVisibility[i];});
      };
      for (const ring of rings) ring.visible=false;
      actors.forEach((actor,i)=>{
        const parent=actor.parent!, normal=feet[i].clone().normalize();
        const forward=camera.position.clone().sub(feet[i]).projectOnPlane(normal).normalize();
        actor.position.copy(parent.worldToLocal(feet[i].clone()));
        actor.quaternion.copy(surfaceOrientation(normal,forward)).premultiply(parent.getWorldQuaternion(new T.Quaternion()).invert());
        actor.visible=true;actor.updateMatrixWorld(true);
      });
    },
    finish(){restore?.();restore=undefined;},
  };
}
