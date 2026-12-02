import { courtyardRoutes, courtyardVisit } from '../shared/courtyard-arrival.ts';
import { arc, heading, walk } from '../shared/planet-plan/sphere.ts';
import { canWalkTutorialConnector, TUTORIAL_NAVIGATION_BUDGET } from '../shared/tutorial-navigation.ts';
import type { GroundWorld } from '../shared/physics/world.ts';
import type { PlanetView } from '../shared/planets.ts';
import type { Vec3 } from '../shared/world.ts';
import type { MinimapPoint, MinimapProjection, MinimapWays } from './planet-minimap-contract.ts';

const STEP = .15;
const COVER = .50; // Existing path clusters include the joints between neighbouring stones.
const key = (point: Vec3) => point.map(value => value.toFixed(7)).join(',');
const cache = new WeakMap<GroundWorld, { projection: MinimapProjection; ways: MinimapWays }>();

export function publicMinimapWays(planet: PlanetView, world: GroundWorld, projection: MinimapProjection): MinimapWays | undefined {
  if (planet.mine || planet.id !== world.planetId || planet.revision !== world.revision) return undefined;
  const known = cache.get(world);
  if (known?.projection === projection) return known.ways;
  const routes = courtyardRoutes(planet).filter(route => route.id !== 'home');
  if (routes.reduce((sum, route) => sum + Math.max(0, route.points.length - 1), 0) >
      TUTORIAL_NAVIGATION_BUDGET.homeSegments) return undefined;

  const radius = world.baseRadius;
  const paths = planet.objects.filter(object => object.kind === 'path').map(object => object.position);
  const paved = (point: Vec3) => paths.some(tile => arc(point, tile, radius) <= COVER);
  const court = courtyardVisit(planet, world);
  const courtRoute = routes.find(route => route.id === court?.target.routeId);
  const edges = new Map<string, { from: Vec3; to: Vec3; connected: boolean; toCourt: boolean }>();
  for (const route of routes) {
    for (let index = 1; index < route.points.length; index++) {
      const from = route.points[index - 1], to = route.points[index];
      const edgeKey = [key(from), key(to)].sort().join('|');
      const known = edges.get(edgeKey);
      if (known) {
        known.toCourt ||= route === courtRoute;
      } else {
        const connected = canWalkTutorialConnector(world, from, to) && canWalkTutorialConnector(world, to, from);
        edges.set(edgeKey, { from, to, connected, toCourt: route === courtRoute });
      }
    }
  }

  const links = new Map<string, { point: Vec3; count: number }>();
  const stone: [MinimapPoint, MinimapPoint][] = [], courtyard: [MinimapPoint, MinimapPoint][] = [];
  const showCourt = !!court?.landmark && !!courtRoute && [...edges.values()].every(edge => !edge.toCourt || edge.connected);
  for (const edge of edges.values()) {
    if (!edge.connected) continue;
    const { from, to } = edge;
    const length = arc(from, to, radius);
    if (length < .01) continue;
    const count = Math.ceil(length / STEP);
    const bearing = heading(from, to);
    let start: Vec3 | null = null;
    for (let i = 0; i < count; i++) {
      const covered = paved(walk(from, bearing, (i + .5) * length / count, radius));
      if (covered && !start) start = i === 0 ? from : walk(from, bearing, i * length / count, radius);
      if (start && (!covered || i === count - 1)) {
        const end = covered ? to : walk(from, bearing, i * length / count, radius);
        const a = projection.project(start), b = projection.project(end);
        if (a && b) (showCourt && edge.toCourt ? courtyard : stone).push([a, b]);
        for (const point of [start === from ? from : null, end === to ? to : null]) {
          if (!point) continue;
          const id = key(point);
          const link = links.get(id);
          if (link) link.count++;
          else links.set(id, { point, count: 1 });
        }
        start = null;
      }
    }
  }
  const junctions = [...links.values()].flatMap(({ point, count }) => {
    const marker = count >= 3 ? projection.project(point) : null;
    return marker ? [marker] : [];
  });
  const plaque = showCourt && courtyard.length && court?.landmark ? projection.project(court.landmark.position) : null;
  const ways = { stone, courtyard, junctions, plaque };
  cache.set(world, { projection, ways });
  return ways;
}
