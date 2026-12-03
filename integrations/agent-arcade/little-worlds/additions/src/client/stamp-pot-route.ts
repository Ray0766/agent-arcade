import { Raycaster, Vector3, type Object3D } from 'three';
import { courtyardRoutes } from '../shared/courtyard-arrival.ts';
import type { HomeSurfaceRoute } from '../shared/home-layout.ts';
import { arc, fromLocal } from '../shared/planet-plan/sphere.ts';
import { objectHeight, objectRadius, type PlanetView, type PlacedObject } from '../shared/planets.ts';
import type { GroundWorld, GroundPose } from '../shared/physics/world.ts';
import { canWalkTutorialConnector, projectTutorialRoute, routeToTutorialTarget } from '../shared/tutorial-navigation.ts';
import type { Vec3 } from '../shared/world.ts';

type GetModel = (id: string) => Object3D | undefined;
export interface StampPotRoute {
  objectId: string; objectVersion: number; planetId: string; revision: number;
  stand: Vec3; route: HomeSurfaceRoute; model: Object3D;
}

function loadedPot(object: PlacedObject, getModel: GetModel) {
  const model = getModel(object.id);
  if (object.kind !== 'flowers' || !model?.parent || model.userData.objectId !== object.id) return;
  for (let node: Object3D | null = model; node; node = node.parent) if (!node.visible) return;
  const normal = model.getWorldPosition(new Vector3());
  if (normal.lengthSq() && normal.angleTo(new Vector3(...object.position)) < 1e-5) return model;
}

// Same standing, range and sight check as the standalone pot in VisitorWatering.
function withinWateringReach(world: GroundWorld, pose: GroundPose, object: PlacedObject) {
  const gap = arc(pose.position, object.position, world.baseRadius);
  if (!pose.grounded || gap < .65 || gap > 1.75 || world.blocked(pose)) return false;
  const eye = new Vector3(...pose.position).multiplyScalar(pose.radius + .9);
  const top = new Vector3(...object.position).multiplyScalar(world.radius(object.position) + .72);
  return world.cameraDistance(eye, top, .06) + .05 >= eye.distanceTo(top);
}

export function stampPotRouteCurrent(target: StampPotRoute, planet: PlanetView, world: GroundWorld, getModel: GetModel) {
  if (planet.mine || planet.id !== target.planetId || world.planetId !== planet.id ||
      world.revision !== target.revision || planet.revision !== target.revision) return false;
  const pot = planet.objects.find(object => object.id === target.objectId);
  return !!pot && pot.version === target.objectVersion && loadedPot(pot, getModel) === target.model;
}

/** Start on an explicit request within an approved visit. Advance one step per frame;
 * discard the iterator on a visit/world change. No player state or navigation input is written. */
export function* startStampPotSearch(planet: PlanetView, world: GroundWorld, pose: GroundPose,
  getModel: GetModel): Generator<void, StampPotRoute | null> {
  if (planet.mine || planet.kind !== 'garden' || planet.id !== world.planetId || planet.revision !== world.revision ||
      !pose.grounded || world.blocked(pose)) return null;
  const from: Vec3 = [...pose.position], radius = world.baseRadius;
  const pots = planet.objects.filter(o => o.kind === 'flowers')
    .sort((a,b) => arc(from,a.position,radius) - arc(from,b.position,radius) || a.id.localeCompare(b.id));
  const lanes = courtyardRoutes(planet);
  const models = planet.objects.flatMap(object => {
    const model = getModel(object.id);
    return model?.visible && model.parent ? [model] : [];
  });
  // A clear ray above the flowers permits watering, but a neighbouring mesh
  // can still hide the clay pot. Check its body against the saved scene objects.
  const ray = new Raycaster();
  function visibleBody(standing: GroundPose, pot: PlacedObject, model: Object3D) {
    const eye = new Vector3(...standing.position).multiplyScalar(standing.radius + .9);
    for (const height of [.22,.34]) {
      const point = model.localToWorld(new Vector3(0,objectHeight(pot)*height,0));
      ray.set(eye,point.clone().sub(eye).normalize());
      ray.far = eye.distanceTo(point) + .02;
      const hit = ray.intersectObjects(models,true)[0];
      // The other direct children of plantedNature('flowers') are its named foliage.
      if (!hit || hit.object.parent !== model || hit.object.name === 'nature:planted-flowers') continue;
      const end = hit.point.clone().addScaledVector(ray.ray.direction,-objectRadius(pot));
      if (world.cameraDistance(eye,end,.02)+.065 >= eye.distanceTo(end)) return true;
    }
    return false;
  }
  const proofs = new Map<string, boolean>();
  const key = (a: Vec3,b: Vec3) => a.join(',') + '|' + b.join(',');
  const connect = (a: Vec3,b: Vec3) => {
    const k = key(a,b), cached = proofs.get(k);
    if (cached !== undefined) return cached;
    const ok = canWalkTutorialConnector(world,a,b);
    proofs.set(k,ok);
    return ok;
  };
  function target(pot: PlacedObject, model: Object3D, stand: Vec3, points: Vec3[]): StampPotRoute {
    return { planetId: planet.id, revision: world.revision, objectId: pot.id, objectVersion: pot.version,
      model, stand, route: {id: 'stamp-pot-' + pot.id, width: .8, points} };
  }
  for (const pot of pots) {
    const model = loadedPot(pot,getModel);
    if (model && withinWateringReach(world,pose,pot) && visibleBody(pose,pot,model)) return target(pot,model,from,[from]);
  }
  for (const pot of pots) {
    const model = loadedPot(pot,getModel);
    if (!model) continue;
    const samples = [1.2,1.48].flatMap(offset => Array.from({length:12},(_,i) => {
      const angle = i*Math.PI/6;
      return fromLocal(pot.position,[offset*Math.cos(angle),offset*Math.sin(angle)],radius);
    })).sort((a,b) => arc(from,a,radius)-arc(from,b,radius));
    for (const stand of samples) {
      yield;
      const standing = world.pose(stand);
      if (!withinWateringReach(world,standing,pot) || !visibleBody(standing,pot,model)) continue;
      if (connect(from,stand)) return target(pot,model,stand,[from,stand]);
      const routes = lanes.map(lane => ({lane, join:projectTutorialRoute(lane.points,stand,radius)}))
        .sort((a,b) => (a.join?.distance ?? Infinity) - (b.join?.distance ?? Infinity));
      for (const {lane,join} of routes) {
        if (!join || join.distance > 8) continue;
        const route = {id:'stamp-pot-' + pot.id, width:.8, points:[...lane.points.slice(0,join.segment+1),join.point,stand]};
        for (;;) {
          yield;
          const result = routeToTutorialTarget({position:from, radius, planetId:planet.id,
            target:{kind:'courtyard',position:stand,planetId:planet.id,routeId:route.id},
            homeRoutes:[...lanes,route],verifyRouteSegments:true,canConnect:connect,
            readProofCache:(a,b) => proofs.get(key(a,b))});
          if (result.connected && result.points.length >= 2) return target(pot,model,stand,result.points);
          if (result.reason !== 'checking') break;
        }
      }
    }
  }
  return null;
}
