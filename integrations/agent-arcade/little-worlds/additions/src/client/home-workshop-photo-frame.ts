import * as T from 'three';
import { libraryMaterials } from '../assets/claude-geometry/blueprint/parts/kit.ts';
import { PartBuilder } from '../assets/claude-geometry/style/geometry.ts';
import type { StyleLibrary } from '../assets/claude-geometry/style/materials.ts';
import type { HomeRoom } from '../shared/home.ts';

/** Render the owner's already loaded print. The caller owns the room and photo access. */
export function createHomeWorkshopPhotoFrame(room: HomeRoom, library: StyleLibrary) {
  const openingWidth = Math.min(1.92, room.depth * .35, (room.height - .99) * 1.6);
  const openingHeight = openingWidth / 1.6;
  const border = .115, width = openingWidth + border * 2, height = openingHeight + border * 2;
  const materials = libraryMaterials(library), builder = new PartBuilder('medium');
  const timber = materials.get('post'), bevel = materials.get('tread'), paper = materials.get('skinInner');
  // The stepped timber rail uses the same profile builder and finishes as the
  // room trim. The inner reveal keeps daylight reflections off the print.
  builder.box(paper, [width - .055, height - .055, .024], { position: [0, 0, .027] }, .006);
  for (const side of [-1, 1]) {
    builder.box(timber, [width, .053, .060], { position: [0, side * (height - .053) / 2, .035] }, .010);
    builder.box(timber, [.053, height - .106, .060], { position: [side * (width - .053) / 2, 0, .035] }, .010);
    builder.box(bevel, [width - .086, .019, .017], { position: [0, side * (height - .090) / 2, .058] }, .004);
    builder.box(bevel, [.019, height - .108, .017], { position: [side * (width - .090) / 2, 0, .058] }, .004);
  }
  const { group: root } = builder.build('home-workshop-photo-frame');
  // On the left wall, on the door side of its window. No footprint or door edits.
  root.position.set(-room.width / 2 + .093, Math.min(1.58, room.height - height / 2 - .18), room.depth * .15);
  root.rotation.y = Math.PI / 2;
  root.visible = false;

  const print = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ toneMapped: false }));
  print.name = 'home-workshop-photo-print';
  print.position.z = .042;
  root.add(print);

  let revision = 0, disposed = false, bitmap: ImageBitmap | null = null;
  function releasePhoto() {
    root.visible = false;
    print.material.map?.dispose();
    print.material.map = null;
    bitmap?.close();
    bitmap = null;
  }

  async function setPhoto(photo: Blob | null) {
    if (disposed) return false;
    const turn = ++revision;
    if (!photo) { releasePhoto(); return true; }

    let decoded: ImageBitmap;
    try {
      decoded = await createImageBitmap(photo, { imageOrientation: 'flipY' });
    } catch {
      return false;
    }
    if (turn !== revision) { decoded.close(); return false; }

    releasePhoto();
    bitmap = decoded;
    const aspect = bitmap.width / bitmap.height;
    print.scale.set(Math.min(openingWidth, openingHeight * aspect), Math.min(openingHeight, openingWidth / aspect), 1);
    const texture = new T.Texture(bitmap);
    texture.colorSpace = T.SRGBColorSpace;
    texture.flipY = false;
    texture.needsUpdate = true;
    print.material.map = texture;
    print.material.needsUpdate = true;
    root.visible = true;
    return true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    revision++;
    releasePhoto();
    root.traverse(object => { if (object instanceof T.Mesh) object.geometry.dispose(); });
    print.material.dispose();
    root.removeFromParent();
  }

  root.userData.disposeOwned = dispose;
  return { root, setPhoto, dispose };
}
