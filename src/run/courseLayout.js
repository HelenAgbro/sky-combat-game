import { RUNNER } from '../aircraft/RunnerController.js';
import { FLIGHT } from '../game/config.js';
import { bossArenaSegment, runnerTier } from './runnerProgress.js';

export const SEGMENT_LENGTH = 336;
export const COURSE_REBASE = SEGMENT_LENGTH * 32;
export const JET_CLEARANCE = Object.freeze({ x: 4.5, y: 2.6, z: 5 });

const lanes = [-1, 0, 1];
const altitude = FLIGHT.startAltitude;

function trail(lane, height, start, count) {
  return Array.from({ length: count }, (_, i) => ({
    x: lane * RUNNER.laneSpacing,
    y: altitude + height * RUNNER.heightSpacing,
    distance: start + i * 21,
  }));
}

function obstacle(kind, firstLane, lastLane, low, high, distance) {
  return {
    kind, distance,
    halfDepth: kind === 'storm' ? 21 : kind === 'cliff' ? 16 : 10,
    minX: firstLane * RUNNER.laneSpacing - 8,
    maxX: lastLane * RUNNER.laneSpacing + 8,
    minY: altitude + low,
    maxY: altitude + high,
  };
}

/** Draw from fixed patterns with a cruise-height opening and room to steer at each join. */
export function courseSegment(index) {
  const start = index * SEGMENT_LENGTH;
  if (index === 0) {
    return {
      safeLane: 1,
      hazards: [{ ...obstacle('cliff', -1, 0, -60, 30, 278), safeLane: 1 }],
      coins: [...trail(0, 0, 52, 7), ...trail(1, 0, 225, 5)],
    };
  }
  const arena = bossArenaSegment(index);
  if (arena >= 0) {
    const lane = arena === 2 ? -1 : 0;
    return { safeLane: lane, hazards: [], coins: arena === 0 ? [] : trail(lane, 0, start + 42, 7) };
  }

  // Introduce each hazard explicitly, then vary their order and openings by segment.
  const hash = Math.imul(index ^ 0x5bf03635, 0x45d9f3b);
  const mix = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b) >>> 0;
  const pattern = index <= 3 ? index - 1 : mix % 3;
  const safeLane = index === 1 ? -1 : index === 2 ? 0 : index === 3 ? 1 : lanes[(mix >>> 8) % 3];
  const blocked = lanes.filter((lane) => lane !== safeLane);
  const gate = start + 203;
  const hangsOverCourse = index === 3 || (mix & 4) !== 0;
  const features = {
    cliff: [-62, 28],
    tower: [-62, 7],
    storm: hangsOverCourse ? [-7, 21] : [-21, 7],
  };
  const kind = ['tower', 'cliff', 'storm'][pattern];
  const [low, high] = features[kind];
  // Adjacent storm cells merge into one cloud bank. Separated cells leave a centre gap.
  const hazards = kind === 'storm' && safeLane !== 0
    ? [obstacle(kind, blocked[0], blocked[1], low, high, gate)]
    : blocked.map((lane) => obstacle(kind, lane, lane, low, high, gate));
  const doubleGate = runnerTier(start) >= 3 && index % 3 === 1;
  const coins = trail(safeLane, 0, start + (doubleGate ? 151 : 125), 7);
  if (kind !== 'cliff') {
    const bonusHeight = kind === 'storm' && hangsOverCourse ? -1 : 1;
    coins.push(...trail(blocked[0], bonusHeight, gate - 22, 3));
  }
  for (const hazard of hazards) hazard.safeLane = safeLane;
  if (doubleGate) {
    const firstLane = blocked[(mix >>> 14) % blocked.length];
    const firstGate = start + 88;
    const barriers = lanes.filter((lane) => lane !== firstLane).map((lane) => ({
      ...obstacle('tower', lane, lane, -62, 7, firstGate),
      safeLane: firstLane,
    }));
    hazards.unshift(...barriers);
    coins.push(...trail(firstLane, 0, start + 44, 2));
  }
  return { safeLane, hazards, coins };
}

/** Sweep the jet's centre against the obstacle expanded by its arcade hitbox. */
export function hitsCourseHazard(from, to, hazard, origin = 0) {
  let enter = 0;
  let exit = 1;
  const z = origin - hazard.distance;
  for (const [axis, min, max] of [
    ['z', z - hazard.halfDepth, z + hazard.halfDepth],
    ['x', hazard.minX, hazard.maxX],
    ['y', hazard.minY, hazard.maxY],
  ]) {
    const low = min - JET_CLEARANCE[axis];
    const high = max + JET_CLEARANCE[axis];
    const delta = to[axis] - from[axis];
    if (Math.abs(delta) < 1e-9) {
      if (from[axis] < low || from[axis] > high) return false;
      continue;
    }
    const a = (low - from[axis]) / delta;
    const b = (high - from[axis]) / delta;
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (enter > exit) return false;
  }
  return true;
}
