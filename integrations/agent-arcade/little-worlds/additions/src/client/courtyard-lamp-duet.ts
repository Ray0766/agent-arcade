import * as T from 'three';
import { lampDuetRole, lampDuetStation, type LampDuetProgress, type LampDuetRole } from '../shared/courtyard-lamp-duet.ts';
import { puzzleLamps, type LampLetter } from '../shared/courtyard-lamp-sequence.ts';
import type { GroundPose, GroundWorld } from '../shared/physics/world.ts';
import { objectHeight, type PlanetView } from '../shared/planets.ts';
import { createCourtyardLampBadge } from './courtyard-lamp-sequence.ts';
import './courtyard-lamp-duet.css';

interface View {
  progress: LampDuetProgress;
  role: LampDuetRole;
  done: boolean;
}
interface Site {
  planet: PlanetView;
  world: GroundWorld;
  pose: GroundPose;
  interactive?: boolean;
}

const letters = ['A', 'B'] as const;
const words = {
  zh: {
    title: '双灯传讯',
    own: (lamp: LampLetter) => `你守 ${lamp} 灯`,
    turn: (lamp: LampLetter) => `轮到你。到 ${lamp} 灯旁接棒。`,
    wait: (role: LampDuetRole, lamp: LampLetter) => `等${role === 'owner' ? '房主' : '访客'}在 ${lamp} 灯回应。`,
    wrong_player: '还没轮到你，等同伴接棒。',
    wrong_lamp: '这盏灯不对，走到本步指定的灯再试。',
    not_at_lamp: '请靠近这盏灯，等站稳再试。',
    done: '传讯完成，两人都接到了。',
    send: (lamp: LampLetter) => `在 ${lamp} 灯接棒`,
  },
  en: {
    title: 'Two-lamp relay',
    own: (lamp: LampLetter) => `Your station is lamp ${lamp}`,
    turn: (lamp: LampLetter) => `Your turn. Go to lamp ${lamp} to relay.`,
    wait: (role: LampDuetRole, lamp: LampLetter) => `Waiting for the ${role === 'owner' ? 'host' : 'visitor'} at lamp ${lamp}.`,
    wrong_player: 'Wait for your partner’s turn.',
    wrong_lamp: 'This is the other lamp. Move to the lamp for this turn.',
    not_at_lamp: 'Move closer to the lamp and try again.',
    done: 'Relay complete. You both received it.',
    send: (lamp: LampLetter) => `Relay at lamp ${lamp}`,
  },
};

const updateText = (node: HTMLElement, value: string) => {
  if (node.textContent !== value) node.textContent = value;
};

export function createCourtyardLampDuet(host: HTMLElement, scene: T.Scene, submit: (lampId: string) => void) {
  const panel = document.createElement('section');
  panel.id = 'courtyard-lamp-duet';
  panel.dataset.i18nVerbatim = '';
  panel.hidden = true;
  const title = document.createElement('strong'), own = document.createElement('span');
  own.className = 'lamp-duet-station';
  const order = document.createElement('div');
  order.className = 'lamp-duet-order';
  const cells = Array.from({ length: 3 }, () => document.createElement('span'));
  order.append(...cells);
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const feedback = document.createElement('p');
  feedback.setAttribute('aria-live', 'polite');
  feedback.className = 'lamp-duet-feedback';
  const send = document.createElement('button');
  send.type = 'button';
  send.id = 'courtyard-lamp-duet-send';
  panel.append(title, own, order, status, feedback, send);
  host.append(panel);

  const badges = letters.map(letter => {
    const marker = createCourtyardLampBadge(letter);
    marker.material.sizeAttenuation = false;
    return marker;
  });
  scene.add(...badges);
  let nearbyId: string | undefined;
  const up = new T.Vector3(), towardPlayer = new T.Vector3();
  send.onclick = () => { if (!panel.hidden && !send.hidden && nearbyId) submit(nearbyId); };

  return { frame(view: View | null, site: Site | null) {
    nearbyId = undefined;
    const lamps = view && site ? puzzleLamps(site.planet, view.progress.puzzle.lamps) : [];
    const available = !!(view && site && lamps.length === 2 && lamps.every(Boolean));
    panel.hidden = !available;
    badges.forEach(marker => { marker.visible = false; });
    if (!available || !view || !site) return;

    const { progress, role, done } = view;
    const active = progress.puzzle.sequence[progress.step];
    badges.forEach((marker, index) => {
      const lamp = lamps[index]!;
      const size = letters[index] === active ? .066 : .054;
      marker.visible = true;
      marker.scale.set(size, size, 1);
      up.fromArray(lamp.position);
      towardPlayer.fromArray(site.pose.position).projectOnPlane(up).normalize();
      // Stand-height placement keeps the letter in the normal follow camera
      // at arm's length, where a label over the lantern is often cropped.
      marker.position.copy(up).multiplyScalar(site.world.radius(lamp.position) + objectHeight(lamp) * .76)
        .addScaledVector(towardPlayer, .24);
    });

    const copy = document.documentElement.lang.startsWith('zh') ? words.zh : words.en;
    updateText(title, copy.title);
    updateText(own, copy.own(role === 'guest' ? 'A' : 'B'));
    for (const [index, cell] of cells.entries()) {
      const completed = index < progress.step;
      const current = index === progress.step;
      const phase = completed ? 'done' : current ? 'next' : 'later';
      if (cell.dataset.phase !== phase) cell.dataset.phase = phase;
      if (current) cell.setAttribute('aria-current', 'step');
      else cell.removeAttribute('aria-current');
      updateText(cell, progress.puzzle.sequence[index] + (completed ? ' ✓' : ''));
    }

    const acting = active ? lampDuetRole(active) : null;
    updateText(status, done || !active || !acting ? copy.done : role === acting ? copy.turn(active) : copy.wait(acting, active));
    const rejected = progress.rejected?.role === role ? progress.rejected.reason : null;
    feedback.hidden = !rejected;
    updateText(feedback, rejected ? copy[rejected] : '');
    const station = !done && site.interactive !== false ? lampDuetStation(site.planet, site.world, site.pose, progress.puzzle) : null;
    nearbyId = station?.lamp.id;
    send.hidden = !station;
    if (station) updateText(send, copy.send(station.letter));
  } };
}
