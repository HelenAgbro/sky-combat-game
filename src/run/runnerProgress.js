export const RUNNER_START_SPEED = 112;
export const RUNNER_MAX_SPEED = 166;
export const RUNNER_MILESTONE_METRES = 1000;
export const BOSS_FIRST_SEGMENT = 6;
export const BOSS_INTERVAL = 9;
export const BOSS_ARENA_SEGMENTS = 3;

const PACE_START = 1400;
const PACE_CAP = 6000;

export function runnerSpeed(distance) {
  const ramp = Math.min(1, Math.max(0, (distance - PACE_START) / (PACE_CAP - PACE_START)));
  return RUNNER_START_SPEED + (RUNNER_MAX_SPEED - RUNNER_START_SPEED) * ramp;
}

export function runnerTier(distance) {
  if (distance >= 5500) return 4;
  if (distance >= 3500) return 3;
  return distance >= PACE_START ? 2 : 1;
}

export function bossArenaSegment(index) {
  if (index < BOSS_FIRST_SEGMENT) return -1;
  const offset = (index - BOSS_FIRST_SEGMENT) % BOSS_INTERVAL;
  return offset < BOSS_ARENA_SEGMENTS ? offset : -1;
}

export function runnerMilestone(number) {
  return { coins: 10 + 5 * Math.min(4, number - 1), missiles: number % 2 === 0 ? 1 : 0 };
}

export function runnerScore(distance, coins, combatScore) {
  return Math.floor(distance / 10) + coins * 10 + combatScore;
}
