import { disposeObject3D, handleFor } from '../assets/claude-geometry/core/dispose.ts';
import type { NellFlower } from '../shared/nell-seedlings.ts';
import * as T from 'three';
import { createNellCutSprig } from './nell-home-garden-art.ts';
import { nurseryTray } from './nell-seedling-art.ts';

function sprigBottle() {
  const radius = T.MathUtils.lerp(.073, .132, .36);
  const height = T.MathUtils.lerp(.36, .21, .36);
  const lip = T.MathUtils.lerp(.024, .076, .56);
  const neck = lip * .83;
  const profile = [
    [0, 0], [radius * .58, 0], [radius * .68, .012],
    [radius * .94, height * .20], [radius, height * .36], [radius * .94, height * .53],
    [radius * .72 + neck * .20, height * .68], [neck, height * .83],
    [neck, height - .018], [lip, height - .012], [lip, height - .004],
    [lip - .004, height], [lip - .011, height - .003],
    [neck - .008, height - .020], [neck - .008, height * .81],
    [radius * .65, height * .60], [radius * .82, height * .36],
    [radius * .52, .023], [0, .023],
  ];
  const material = new T.MeshStandardMaterial({ color: '#a8bea4', roughness: .85 });
  material.userData.ownedResource = true;
  const jar = new T.Mesh(new T.LatheGeometry(profile.map(([r, y]) => new T.Vector2(r, y)), 24), material);
  jar.castShadow = jar.receiveShadow = true;
  return jar;
}

/** Attach a small bottle beside the two original mother-pot positions. */
export function createHomeNellSprigDisplay(tray:T.Group) {
  const root=new T.Group();
  root.name='home-nell-sprig-display';
  // The outer front corner keeps the vase clear of both mothers and the
  // plaque, while the window-side space remains available to the bouquet.
  const side=tray.position.x<.65?-1:1;
  root.position.set(side*.403,0,.254);
  const perch=nurseryTray(.215,.227);
  perch.name='home-nell-sprig-perch';
  perch.position.y=-.006;
  root.add(perch);
  const bottle=sprigBottle();
  bottle.name='home-nell-sprig-bottle';
  bottle.position.y=-.006;
  bottle.scale.setScalar(.83);
  const lip=new T.Box3().setFromObject(bottle).max.y;
  root.add(bottle);
  tray.add(root);
  const art=handleFor(root);
  let color:NellFlower|null=null;
  let flowers:T.Group|undefined;

  return {
    object:root,
    setColor(next:NellFlower|null) {
      if(art.disposed||color===next)return;
      if(flowers)disposeObject3D(flowers);
      flowers=undefined;
      color=next;
      if(next){
        flowers=createNellCutSprig(next);
        flowers.name='home-nell-sprig-'+next;
        // The same cut stem enters the mouth of the bottle. Lift its head
        // above the mother pots so it reads as a single taller sprig.
        flowers.scale.setScalar(.9);
        flowers.rotation.z=-side*.20;
        flowers.position.y=lip-.043;
        root.add(flowers);
      }
    },
    dispose:art.dispose,
  };
}
