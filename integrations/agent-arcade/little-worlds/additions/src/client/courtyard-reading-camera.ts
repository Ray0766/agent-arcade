import { Box3, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { Object3D } from 'three';
import type { GroundWorld } from '../shared/physics/world.ts';
import type { CameraShipCollision } from './camera-ship-collision.ts';

const angles = [.32,-.32,0,.63,-.63,.91,-.91];
const distances = [1.75,2.10,2.55,3.15];

export class CourtyardReadingCamera {
  private readonly shot = new PerspectiveCamera();
  private readonly position = new Vector3();
  private readonly quaternion = new Quaternion();
  private readonly projection = new Matrix4();
  private readonly inverse = new Matrix4();

  draw(camera: PerspectiveCamera, world: GroundWorld, ship: CameraShipCollision, reader: Object3D,
    visitor: Object3D, width: number, height: number, render: () => void) {
    const head = reader.getObjectByName('head'), book = reader.getObjectByName('courtyard-story-book');
    if (!head || !book?.visible || !width || !height) { render(); return; }

    const feet = reader.getWorldPosition(new Vector3());
    const up = feet.clone().normalize();
    const face = head.getWorldPosition(new Vector3()).lerp(head.localToWorld(new Vector3(0,0,.18)),.7);
    const page = new Box3().setFromObject(book).getCenter(new Vector3());
    const middle = face.clone().lerp(page,.42);
    const visitorFeet = visitor.getWorldPosition(new Vector3());
    const visitorUp = visitorFeet.clone().normalize();
    const front = visitorFeet.clone().sub(feet).projectOnPlane(up).normalize();
    if (!front.lengthSq()) { render(); return; }

    const shot = this.shot;
    shot.fov = 49;
    shot.near = camera.near;
    shot.far = camera.far;
    shot.up.copy(up);
    const mobile = width <= 650;
    shot.setViewOffset(width,height,mobile?0:width*.14,mobile?height*.15:0,width,height);
    // The terrain proxy covers houses and posts. The parked ship has its own
    // animated solid envelope, which is absent from the terrain.
    const clear = (from: Vector3,to: Vector3) => {
      const depth = from.distanceTo(to);
      return world.cameraDistance(from,to,.07) + .035 >= depth &&
        ship.distance(from,to,.10) + .025 >= depth;
    };
    const body = visitorFeet.clone().addScaledVector(visitorUp,.84);
    const crown = visitorFeet.clone().addScaledVector(visitorUp,1.44);
    const coveredByVisitor = (from: Vector3,to: Vector3) => {
      const ray = to.clone().sub(from), length = ray.lengthSq();
      return [body,crown].some(point=>{
        const along = point.clone().sub(from).dot(ray)/length;
        return along > 0 && along < 1 && from.clone().addScaledVector(ray,along).distanceTo(point) < .43;
      });
    };
    let found = false;
    for (const distance of distances) {
      for (const angle of angles) {
        shot.position.copy(middle).addScaledVector(front.clone().applyAxisAngle(up,angle),distance)
          .addScaledVector(up,.20);
        if (Math.min(shot.position.distanceTo(body),shot.position.distanceTo(crown)) < .63) continue;
        if (!clear(face,shot.position) || !clear(page,shot.position) ||
            coveredByVisitor(shot.position,face) || coveredByVisitor(shot.position,page)) continue;
        shot.lookAt(middle);
        shot.updateMatrixWorld(true);
        found = true;
        break;
      }
      if (found) break;
    }
    if (!found) { render(); return; }

    // Apply only while submitting the normal scene. Movement, input and the
    // next exploration frame continue to use the original camera.
    this.position.copy(camera.position);
    this.quaternion.copy(camera.quaternion);
    this.projection.copy(camera.projectionMatrix);
    this.inverse.copy(camera.projectionMatrixInverse);
    try {
      camera.position.copy(shot.position);
      camera.quaternion.copy(shot.quaternion);
      camera.projectionMatrix.copy(shot.projectionMatrix);
      camera.projectionMatrixInverse.copy(shot.projectionMatrixInverse);
      camera.updateMatrixWorld(true);
      render();
    } finally {
      camera.position.copy(this.position);
      camera.quaternion.copy(this.quaternion);
      camera.projectionMatrix.copy(this.projection);
      camera.projectionMatrixInverse.copy(this.inverse);
      camera.updateMatrixWorld(true);
    }
  }
}
