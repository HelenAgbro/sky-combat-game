import { SEGMENT_LENGTH, courseSegment } from '../run/courseLayout.js';
import { bossArenaSegment, runnerTier } from '../run/runnerProgress.js';

export const RUNNER_KILL_COINS = 5;
export const BOSS_KILL_COINS = 25;
export const BOSS_KILL_SCORE = 600;
export const BOSS_DURATION = 5.55;

export const RUNNER_ATTACKS = Object.freeze({
  cannon: { warningAt: 0.34, fireAt: 1.03, interval: 0.14, count: 2, speed: 235, damage: 13 },
  burst: { warningAt: 0.21, fireAt: 0.94, interval: 0.11, count: 3, speed: 265, damage: 17 },
  missile: { warningAt: 0.28, fireAt: 1.02, interval: 0, count: 1, speed: 152, damage: 28 },
});

export const BOSS_VOLLEYS = [
  { warningAt: 0.58, fireAt: 1.4, kind: 'cannon', lanes: [0] },
  { warningAt: 2.18, fireAt: 3.02, kind: 'missile', lanes: [-1, 1] },
  { warningAt: 3.84, fireAt: 4.68, kind: 'missile', lanes: [0, 1] },
];

/** Put attack passes in open stretches, leaving time to see and steer through the next gate. */
export function runnerEncounter(segmentIndex) {
  if (segmentIndex === 0) {
    return { distance: 338, attack: 'cannon', role: 'fighter', side: 0, count: 1, range: 183, speed: 17 };
  }
  const arena = bossArenaSegment(segmentIndex);
  if (arena === 0) return { distance: segmentIndex * SEGMENT_LENGTH + 50, role: 'boss' };
  if (segmentIndex === 1 || arena >= 0 || bossArenaSegment(segmentIndex + 1) === 0) return null;
  const nextHazards = courseSegment(segmentIndex + 1).hazards;
  if (nextHazards[0]?.distance !== nextHazards.at(-1)?.distance) return null;

  const segment = courseSegment(segmentIndex);
  const pace = runnerTier(segmentIndex * SEGMENT_LENGTH);
  const role = segmentIndex % 3 === 2 ? 'drone' : 'fighter';
  return {
    distance: segment.hazards.at(-1).distance + 63,
    attack: role === 'drone' ? 'missile' : pace >= 3 ? 'burst' : 'cannon',
    role,
    side: segmentIndex % 2 === 0 ? 1 : -1,
    count: pace >= 3 ? 3 : segmentIndex >= 3 && role === 'fighter' ? 2 : 1,
    range: 249,
    speed: role === 'drone' ? 27 : 36,
  };
}
