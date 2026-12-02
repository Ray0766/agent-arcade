import * as T from 'three';
import radioUrl from '../assets/kenney-furniture/radio.glb?url';
import { CHEST } from '../assets/claude-geometry/blueprint/parts/home/furniture.ts';
import { fitFurnitureModel } from './home-furniture-models.ts';

let loading: Promise<void> | undefined;
let model: T.Group | undefined;
const bodySize: [number, number, number] = [.49, .355, .152];

export function prepareCourtyardRadio() {
  return loading ??= fitFurnitureModel({ url: radioUrl, size: bodySize, turn: Math.PI }).then(root => {
    root.traverse(node => {
      if (node instanceof T.Mesh) {
        node.castShadow = node.receiveShadow = true;
        node.userData.courtyardRadio = true;
      }
    });
    model = root;
  }).catch(() => { loading = undefined; });
}

export function addCourtyardRadio(root: T.Group) {
  const radio = new T.Group();
  radio.name = 'courtyard-radio';
  radio.position.set(0, CHEST.top, .18);
  let fallback: T.Mesh<T.BoxGeometry, T.MeshStandardMaterial> | undefined;
  if (model) radio.add(model.clone(true));
  else {
    const caseMesh = new T.Mesh(new T.BoxGeometry(bodySize[0], .21, bodySize[2]),
      new T.MeshStandardMaterial({ color: '#725144' }));
    fallback = caseMesh;
    caseMesh.userData.courtyardRadio = true;
    caseMesh.position.y = .105;
    radio.add(caseMesh);
  }
  const lamp = new T.Mesh(new T.BoxGeometry(.096, .043, .176), new T.MeshBasicMaterial());
  lamp.position.set(.120, .125, 0);
  lamp.name = 'courtyard-radio-indicator';
  lamp.raycast = () => {};
  lamp.userData.courtyardRadio = true;
  radio.add(lamp);
  root.add(radio);
  setCourtyardRadioIndicator(root, 'off');
  return () => {
    lamp.geometry.dispose();
    lamp.material.dispose();
    fallback?.geometry.dispose();
    fallback?.material.dispose();
    radio.removeFromParent();
  };
}

export function setCourtyardRadioIndicator(root: T.Group, status: 'off' | 'playing' | 'quiet') {
  const lamp = root.getObjectByName('courtyard-radio-indicator');
  if (!(lamp instanceof T.Mesh) || !(lamp.material instanceof T.MeshBasicMaterial)) return;
  lamp.material.color.set(status === 'playing' ? '#a5fa9b' : status === 'quiet' ? '#ffd484' : '#474338');
  lamp.scale.x = status === 'off' ? .68 : 1.42;
}
