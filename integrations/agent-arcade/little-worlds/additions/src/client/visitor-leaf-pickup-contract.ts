import type { Object3D, Scene } from 'three';
import type { GroundPose, GroundWorld } from '../shared/physics/world.ts';
import type { PlacedObject } from '../shared/planets.ts';

export interface VisitorLeafHands {
  canHoldLeaf(): boolean;
  tryHoldLeaf(model: Object3D): boolean;
  holdsLeaf(model: Object3D): boolean;
  releaseLeaf(model: Object3D): void;
}

export interface VisitorLeafPickupOptions {
  scene: Scene;
  host: HTMLElement;
  releaseView(): void;
  hands: VisitorLeafHands;
}

export interface VisitorLeafPickupFrame {
  scope: string;
  world: GroundWorld;
  pose: GroundPose;
  objects: readonly PlacedObject[];
  getModel(id: string): Object3D | undefined;
  ready: boolean;
  reduced: boolean;
  now: number;
}

export interface VisitorLeafPickup {
  frame(site: VisitorLeafPickupFrame | null): void;
  snapshot?(): { phase: 'idle' | 'falling' | 'ground' | 'held'; tree: string | null; drop: number[] | null; leaf: number[] | null };
}

export type CreateVisitorLeafPickup = (options: VisitorLeafPickupOptions) => VisitorLeafPickup;
