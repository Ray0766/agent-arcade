import { Group, Mesh, MeshStandardMaterial, SpotLight, Vector3 } from 'three';
import type { Emitter } from '../assets/claude-geometry/style/practical.ts';

interface LampAppearance {
  shades: Map<MeshStandardMaterial, number>;
  anchor?: Vector3;
  lit?: boolean;
}

const appearances = new WeakMap<Group, LampAppearance>();

/** Use the existing lens, shader and emitter anchor for both placed lantern models. */
export function setCourtyardLampLit(group: Group, lit: boolean | undefined): void {
  let appearance = appearances.get(group);
  if (appearance?.lit === lit) return;
  if (!appearance) {
    const shades = new Map<MeshStandardMaterial, number>();
    group.traverse(node => {
      if (!(node instanceof Mesh)) return;
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (material instanceof MeshStandardMaterial && !material.userData.sharedResource && material.emissive.getHex()) {
          shades.set(material, material.emissiveIntensity);
        }
      }
    });
    const emitter = (group.userData.emitters as Emitter[] | undefined)
      ?.find(source => source.kind === 'flood' || source.kind === 'street');
    appearance = { shades, anchor: emitter && new Vector3(...emitter.position) };
    appearances.set(group, appearance);
  }
  appearance.lit = lit;
  for (const [shade, original] of appearance.shades) shade.emissiveIntensity = lit === false ? 0 : original;
}

const SLOT_COUNT = 3;
const VIEWER_REACH_SQUARED = 12 ** 2;
const LIGHT_REACH = 3.2;
const LIGHT_INTENSITY = 8;

/** A fixed number of short, downward cones. A distant or crowded lamp still
 * shows its own lit lens; nearby pools use the existing village lighting. */
export class CourtyardLampLights {
  readonly group = new Group();
  private readonly spots: SpotLight[] = [];
  private readonly modelPosition = new Vector3();

  constructor() {
    this.group.name = 'courtyard-lamp-lights';
    for (let i = 0; i < SLOT_COUNT; i++) {
      const light = new SpotLight('#ffbe7f', 0, LIGHT_REACH, .67, .8, 2);
      this.group.add(light, light.target);
      this.spots.push(light);
    }
  }

  update(models: Iterable<Group>, viewer: Vector3): void {
    const nearby: { model: Group; anchor: Vector3; range: number }[] = [];
    for (const model of models) {
      const lamp = appearances.get(model);
      if (lamp?.lit !== true || !lamp.anchor || !model.visible || !model.parent) continue;
      const range = model.getWorldPosition(this.modelPosition).distanceToSquared(viewer);
      if (range <= VIEWER_REACH_SQUARED) nearby.push({ model, anchor: lamp.anchor, range });
    }
    nearby.sort((a, b) => a.range - b.range);
    this.spots.forEach((light, index) => {
      const match = nearby[index];
      light.intensity = match ? LIGHT_INTENSITY : 0;
      if (!match) return;
      const { model, anchor } = match;
      light.position.copy(anchor);
      light.position.y -= .22;
      model.localToWorld(light.position);
      light.target.position.copy(anchor);
      light.target.position.y -= LIGHT_REACH;
      model.localToWorld(light.target.position);
    });
  }
}
