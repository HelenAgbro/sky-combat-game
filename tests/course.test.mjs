import assert from 'node:assert/strict';
import test from 'node:test';
import { closestApproach } from '../src/combat/collisions.js';
import { BOSS_DURATION, BOSS_VOLLEYS, runnerEncounter, RUNNER_ATTACKS } from '../src/combat/runnerWaves.js';
import { RunnerController, RUNNER } from '../src/aircraft/RunnerController.js';
import { COURSE_REBASE, courseSegment, hitsCourseHazard, JET_CLEARANCE, SEGMENT_LENGTH } from '../src/run/courseLayout.js';
import { FLIGHT, RENDER } from '../src/game/config.js';
import { BOSS_ARENA_SEGMENTS, runnerMilestone, runnerScore, runnerSpeed, RUNNER_MAX_SPEED } from '../src/run/runnerProgress.js';

const step = RENDER.fixedStep;

function flyTo(jet, distance, hazards, coins, collected) {
  while (jet.distance < distance) {
    jet.step(step);
    if (-jet.position.z >= COURSE_REBASE) jet.rebaseCourse(COURSE_REBASE);
    for (const hazard of hazards) {
      assert.equal(hitsCourseHazard(jet.previousPosition, jet.position, hazard, jet.courseOrigin), false);
    }
    for (const coin of coins) {
      const position = { x: coin.x, y: coin.y, z: jet.courseOrigin - coin.distance };
      if (closestApproach(jet.previousPosition, jet.position, position) <= 8.5) collected.add(coin);
    }
  }
}

test('the opening pays seven coins on a straight flight before the first lane change', () => {
  const jet = new RunnerController({ progressive: true });
  const segment = courseSegment(0);
  const collected = new Set();
  flyTo(jet, 185, segment.hazards, segment.coins, collected);
  assert.equal(collected.size, 7);
});

test('cruise-height trails remain reachable through 128 segments and floating-origin shifts', () => {
  const jet = new RunnerController({ progressive: true });
  const kinds = new Set();
  let doubleGates = 0;
  for (let index = 0; index < 128; index += 1) {
    const segment = courseSegment(index);
    const collected = new Set();
    for (const hazard of segment.hazards) kinds.add(hazard.kind);
    if (index === 0) flyTo(jet, 185, segment.hazards, segment.coins, collected);
    const gates = segment.hazards.filter((hazard, p, hazards) => p === 0 || hazards[p - 1].distance !== hazard.distance);
    if (gates.length > 1) doubleGates += 1;
    if (gates.length === 0) jet.move('lane', segment.safeLane - jet.lane);
    for (const gate of gates) {
      while (jet.lane !== gate.safeLane) {
        jet.move('lane', Math.sign(gate.safeLane - jet.lane));
        // Give a second tap time to register even on a two-lane switch.
        flyTo(jet, jet.distance + jet.speed * 0.14, segment.hazards, segment.coins, collected);
      }
      flyTo(jet, gate.distance + gate.halfDepth + JET_CLEARANCE.z + 3, segment.hazards, segment.coins, collected);
    }
    flyTo(jet, (index + 1) * SEGMENT_LENGTH, segment.hazards, segment.coins, collected);
    assert.equal(collected.size, segment.coins.filter((coin) => coin.y === FLIGHT.startAltitude).length, `segment ${index}`);
  }
  assert.deepEqual(kinds, new Set(['cliff', 'tower', 'storm']));
  assert.ok(doubleGates > 1);
  assert.equal(jet.courseOrigin, COURSE_REBASE * 4);
  assert.equal(jet.speed, RUNNER_MAX_SPEED);
});

test('swept collision follows the obstacle depth and preserves both altitude bypasses', () => {
  const upper = courseSegment(1).hazards[0];
  const lower = courseSegment(3).hazards[0];
  function cross(hazard, height, origin = 0) {
    const x = (hazard.minX + hazard.maxX) / 2;
    const y = FLIGHT.startAltitude + height * RUNNER.heightSpacing;
    return hitsCourseHazard({ x, y, z: origin - hazard.distance + 50 }, { x, y, z: origin - hazard.distance - 50 }, hazard, origin);
  }
  assert.ok(cross(upper, 0));
  assert.ok(cross(lower, 0, COURSE_REBASE));
  assert.equal(cross(upper, 1), false);
  assert.equal(cross(lower, -1, COURSE_REBASE), false);
});

test('runner attacks give time to dodge and finish before the next course gate', () => {
  const formations = new Set();
  for (let segment = 0; segment < 96; segment += 1) {
    const wave = runnerEncounter(segment);
    if (!wave || wave.role === 'boss') continue;
    formations.add(wave.count);
    const previousGate = courseSegment(segment).hazards.at(-1);
    const nextGate = courseSegment(segment + 1).hazards[0];
    assert.ok(wave.distance > previousGate.distance + previousGate.halfDepth + 5);
    assert.ok(wave.distance + wave.range < nextGate.distance - nextGate.halfDepth);
    const attack = RUNNER_ATTACKS[wave.attack];
    assert.ok(attack.fireAt - attack.warningAt >= 0.65);
    const lastRound = attack.fireAt + attack.interval * (attack.count - 1);
    const speed = runnerSpeed(wave.distance + 250);
    const closing = speed + wave.speed;
    const projectileTime = (wave.range - closing * lastRound) / (speed + attack.speed);
    assert.ok(wave.distance + speed * (lastRound + projectileTime) < nextGate.distance - nextGate.halfDepth - 5);
  }
  assert.deepEqual(formations, new Set([1, 2, 3]));
});

test('boss volleys leave a lane open and the carrier can retreat at maximum course speed', () => {
  let bosses = 0;
  for (let segment = 0; segment < 100; segment += 1) {
    const encounter = runnerEncounter(segment);
    if (encounter?.role !== 'boss') continue;
    bosses += 1;
    for (let offset = 0; offset < BOSS_ARENA_SEGMENTS; offset += 1) {
      assert.equal(courseSegment(segment + offset).hazards.length, 0);
    }
    const end = (segment + BOSS_ARENA_SEGMENTS) * SEGMENT_LENGTH;
    assert.ok(encounter.distance + BOSS_DURATION * RUNNER_MAX_SPEED < end);
  }
  assert.ok(bosses > 1);
  for (const volley of BOSS_VOLLEYS) {
    assert.ok(new Set(volley.lanes).size < 3);
    assert.ok(volley.fireAt - volley.warningAt >= 0.8);
  }
});

test('runner progression caps speed and rewards distance, coins and combat', () => {
  assert.equal(runnerSpeed(1000), RUNNER.speed);
  assert.ok(runnerSpeed(3000) > RUNNER.speed);
  assert.equal(runnerSpeed(10_000), RUNNER_MAX_SPEED);
  assert.deepEqual(runnerMilestone(1), { coins: 10, missiles: 0 });
  assert.deepEqual(runnerMilestone(2), { coins: 15, missiles: 1 });
  assert.equal(runnerMilestone(10).coins, 30);
  assert.equal(runnerScore(1500, 10, 100), 350);
});
