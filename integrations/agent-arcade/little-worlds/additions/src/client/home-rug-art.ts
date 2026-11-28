import * as T from 'three';
import { HOME_RUG_SIZE } from '../shared/home.ts';
import { applyArtMaterial } from './art-profile.ts';

function wovenPattern() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const g = canvas.getContext('2d')!;
  g.beginPath();
  g.roundRect(2, 2, 508, 380, 22);
  g.clip();

  g.fillStyle = '#42685e';
  g.fillRect(0, 0, 512, 384);
  g.fillStyle = '#578378';
  g.fillRect(31, 30, 450, 324);
  g.strokeStyle = '#ccb99a';
  g.lineWidth = 5;
  g.strokeRect(23, 22, 466, 340);
  g.strokeStyle = '#90a899';
  g.lineWidth = 2;
  g.strokeRect(35, 34, 442, 316);

  g.strokeStyle = '#bac0a5';
  g.lineWidth = 4;
  for (const x of [133, 256, 379]) {
    g.beginPath();
    g.moveTo(x, 157);
    g.lineTo(x + 37, 192);
    g.lineTo(x, 227);
    g.lineTo(x - 37, 192);
    g.closePath();
    g.stroke();
  }

  g.fillStyle = '#ddd0a9';
  g.globalAlpha = .20;
  for (let x = 4; x < 512; x += 5) {
    for (let y = 4 + x % 6; y < 384; y += 8) g.fillRect(x, y, 2, 1);
  }
  return canvas;
}

/** The original woven design sits just above the floor, with no raised trim. */
export function createHomeRug() {
  const [width, depth] = HOME_RUG_SIZE;
  const map = new T.CanvasTexture(wovenPattern());
  map.colorSpace = T.SRGBColorSpace;
  const material = applyArtMaterial(new T.MeshStandardMaterial({ map, roughness: 1, alphaTest: .5 }));
  material.userData.ownedResource = map.userData.ownedResource = true;
  const rug = new T.Mesh(new T.PlaneGeometry(width, depth), material);
  rug.rotation.x = -Math.PI / 2;
  // The wooden board surface is at .014 m, just below the textile.
  rug.position.y = .021;
  rug.receiveShadow = true;
  rug.userData.homeRug = true;
  return rug;
}
