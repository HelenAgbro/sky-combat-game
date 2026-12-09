/**
 * Sky Combat — the fight.
 *
 * One object owns everything that can shoot, be shot at, or be flown into, and resolves the
 * collisions between them. It runs on the fixed simulation step, which is what makes pause
 * work: when the game is paused the step is not taken, so no enemy moves, no shot travels
 * and no cooldown ticks, without this code knowing anything about pausing.
 *
 * Three rules hold the whole thing together:
 *
 * 1. **Everything is pooled.** Enemies, hazards, shots and impact flashes are created once
 *    and reused, so ten minutes of fighting costs the same as ten seconds.
 * 2. **A thing that is hit is removed in the same breath as it is scored.** A shot that
 *    connects is released immediately, so it cannot hit twice; an enemy that dies is
 *    released inside the same call that awards the kill, so it cannot be killed twice.
 * 3. **The run ends exactly once.** `#ended` is set the first time the hull reaches zero
 *    and nothing after that can fire a second game over.
 */
import { Group, Vector3 } from 'three';
import { RUNNER } from '../aircraft/RunnerController.js';
import { BOUNDS, COMBAT, FLIGHT, RUN } from '../game/config.js';
import { clamp, createSeededRandom } from '../game/math.js';
import { Enemies, RUNNER_BOSS } from './Enemies.js';
import { Impacts } from './Impacts.js';
import { Obstacles } from './Obstacles.js';
import { Projectiles } from './Projectiles.js';
import { sweptSphereHit, spheresOverlap } from './collisions.js';
import { difficultyAt } from './difficulty.js';
import { BOSS_KILL_COINS, BOSS_KILL_SCORE, BOSS_VOLLEYS, runnerEncounter, RUNNER_ATTACKS, RUNNER_KILL_COINS } from './runnerWaves.js';

/** The player's hit volume, in metres. A little smaller than the aircraft looks. */
const PLAYER_RADIUS = 5;

/** Where shots leave the aircraft, measured from its origin along its own nose. */
const MUZZLE_FORWARD = 6.5;

/** How the special ammunition is tuned. Defaulted here so `Combat` can be built without it. */
const POWERUP_TUNING = RUN.powerups;

const _origin = new Vector3();
const _direction = new Vector3();
const _point = new Vector3();
const _spread = new Vector3();
const _velocity = new Vector3();
const _targetOffset = new Vector3();
const _previousOffset = new Vector3();
const _currentOffset = new Vector3();
const _zero = new Vector3();
const NOSE = new Vector3(0, 0, -1);
const INCOMING = new Vector3(0, 0, 1);

function movingHit(shot, previous, current, radius) {
  return sweptSphereHit(
    _previousOffset.subVectors(shot.previous, previous),
    _currentOffset.subVectors(shot.position, current),
    _zero,
    radius,
  );
}

/** Lead a moving arcade target by the time it takes the pooled projectile to meet it. */
export function aimDirection(origin, target, velocity, speed, out) {
  out.subVectors(target, origin);
  const dot = out.dot(velocity);
  const squared = out.lengthSq();
  const discriminant = dot ** 2 + (speed ** 2 - velocity.lengthSq()) * squared;
  const denominator = Math.sqrt(Math.max(0, discriminant)) - dot;
  if (denominator > 0) out.addScaledVector(velocity, squared / denominator);
  return out.normalize();
}

export class Combat {
  #group;
  #enemies;
  #obstacles;
  #playerShots;
  #runnerMissiles;
  #enemyMissiles;
  #encounterSegment = 0;
  #nextEncounter = runnerEncounter(0);
  #bossEncounters = 0;
  #bossesDefeated = 0;
  #enemyMissilesFired = 0;
  #lastDamageSource = null;
  #enemyShots;
  #impacts;
  #config;
  #random;
  #listeners = new Map();

  #spawnTimer = 0;
  #opening = true;
  #underFire = 0;
  #enemyShotsFired = 0;
  #lastKill = null;
  #lastKillCoins = 0;
  #cooldown = 0;
  #grace = 0;
  #ended = false;
  /** 0–1: where the run is on the difficulty ramp. Reported, never used twice. */
  #level = 0;
  #hull = 0;
  #hullMax;
  #weapon = null;
  #kills = 0;
  #score = 0;
  #shotsFired = 0;
  #hits = 0;
  /** Special ammunition: more damage, and a tracer you can see the difference with. */
  #specialAmmo = false;
  #damageScale = 1;
  #tracerScale = 1;

  constructor({ preset, config = COMBAT, seed = 1337 }) {
    this.#config = config;
    this.#random = createSeededRandom(seed);

    this.#group = new Group();
    this.#group.name = 'combat';

    this.#enemies = new Enemies({ preset, config: config.enemies, seed: seed + 11 });
    this.#obstacles = new Obstacles({ preset, config: config.obstacles, seed: seed + 29 });
    this.#playerShots = new Projectiles({
      capacity: config.gun.capacity,
      colour: '#ffe283',
      radius: 0.22,
      length: 9,
      name: 'player-shots',
    });
    this.#enemyShots = new Projectiles({
      capacity: config.enemyGun.capacity,
      colour: '#ff3e72',
      radius: 0.48,
      length: 17,
      name: 'enemy-shots',
    });
    this.#impacts = new Impacts({ capacity: preset.impacts ?? 32 });

    this.#group.add(
      this.#enemies.group,
      this.#obstacles.group,
      this.#playerShots.mesh,
      this.#enemyShots.mesh,
      this.#impacts.mesh,
    );

    this.#hullMax = config.hull.max;
    this.#hull = this.#hullMax;
  }

  get group() {
    return this.#group;
  }

  get enemies() {
    return this.#enemies;
  }

  get obstacles() {
    return this.#obstacles;
  }

  /** The impact pool, so pickups can flash with the same one draw call. */
  get impacts() {
    return this.#impacts;
  }

  /** True while the heavy rounds power-up is running. */
  get specialAmmo() {
    return this.#specialAmmo;
  }

  get hull() {
    return this.#hull;
  }

  get kills() {
    return this.#kills;
  }

  get ended() {
    return this.#ended;
  }

  /** Clear the fight back to the start of a run. Nothing is reallocated. */
  reset({ armour = 5, weapon = null } = {}) {
    this.#enemies.releaseAll();
    this.#obstacles.releaseAll();
    this.#playerShots.releaseAll();
    this.#runnerMissiles?.releaseAll();
    this.#enemyShots.releaseAll();
    this.#enemyMissiles?.releaseAll();
    this.#impacts.releaseAll();

    this.#spawnTimer = this.#config.enemies.firstSpawn;
    this.#opening = true;
    this.#underFire = 0;
    this.#enemyShotsFired = 0;
    this.#enemyMissilesFired = 0;
    this.#lastDamageSource = null;
    this.#encounterSegment = 0;
    this.#nextEncounter = runnerEncounter(0);
    this.#bossEncounters = 0;
    this.#bossesDefeated = 0;
    this.#lastKill = null;
    this.#lastKillCoins = 0;
    this.#cooldown = 0;
    this.#grace = 0;
    this.#ended = false;
    this.#level = 0;
    this.#hullMax = Math.round(this.#config.hull.max * (1 + (armour - 5) * 0.08));
    this.#hull = this.#hullMax;
    this.#weapon = weapon;
    this.#kills = 0;
    this.#score = 0;
    this.#shotsFired = 0;
    this.#hits = 0;
    this.setSpecialAmmo(false);
    this.#obstacles.reset();
  }

  /**
   * Load or unload the special ammunition.
   *
   * Idempotent: the game sets this from the power-up's state every step rather than on an
   * event, so a timer that expires mid-frame cannot leave the gun loaded. Returns whether
   * the state actually changed, which is what the muzzle flash keys off.
   *
   * @param {boolean} on
   * @param {object} [tuning] the `powerups` block of `RUN`
   */
  setSpecialAmmo(on, tuning = POWERUP_TUNING) {
    const next = Boolean(on);
    if (next === this.#specialAmmo) return false;

    this.#specialAmmo = next;
    this.#damageScale = next ? (tuning?.specialDamageScale ?? 2.2) : 1;
    this.#tracerScale = next ? (tuning?.specialTracerScale ?? 1.7) : 1;
    this.#playerShots.setColour(next ? '#bff0ff' : '#ffe283');
    return true;
  }

  /**
   * Mark the run over without a game-over of the fight's own.
   *
   * Fuel exhaustion ends a run that the hull had nothing to do with, and the fight still has
   * to stop: this is the one door into `#ended` that does not emit `destroyed`. Idempotent,
   * so ending a run that has already ended is free.
   *
   * @returns {boolean} whether this call ended it
   */
  finish() {
    if (this.#ended) return false;
    this.#ended = true;
    return true;
  }

  /**
   * One simulation step of the fight.
   *
   * @param {number} dt seconds
   * @param {object} player the player's `AircraftController`
   */
  update(dt, player) {
    if (this.#ended) {
      // The wreck keeps falling, but nothing else happens: no spawns, no shots, no hits.
      this.#playerShots.update(dt);
      this.#enemyShots.update(dt);
      return;
    }

    /*
     * Difficulty is read from the distance the aircraft has actually covered, not from the
     * clock. `player.distance` is the same odometer the results screen reports, so the fight
     * and the scoreboard can never disagree about how far the run has got.
     */
    const difficulty = difficultyAt(player.distance, this.#config);
    this.#level = difficulty.level;
    if (this.#grace > 0) this.#grace = Math.max(0, this.#grace - dt);
    if (this.#underFire > 0) this.#underFire = Math.max(0, this.#underFire - dt);

    // Spawn.
    this.#spawnTimer -= dt;
    if (this.#spawnTimer <= 0) {
      this.#spawnTimer = difficulty.spawnInterval;
      if (this.#enemies.spawn(player, this.#opening)) this.#opening = false;
    }

    this.#enemies.update(dt, player, difficulty.speed);
    this.#obstacles.update(dt, player, difficulty.obstacleInterval);

    this.#firePlayerGun(dt, player);
    this.#fireEnemyGuns(dt, player, difficulty);

    this.#playerShots.update(dt);
    this.#enemyShots.update(dt);

    this.#resolvePlayerShots();
    this.#resolvePlayerHits(player);
  }

  /** Update the rendered projectiles and camera-facing impact flashes. */
  updateVisuals(dt, camera) {
    this.#playerShots.updateVisuals();
    this.#enemyShots.updateVisuals();
    this.#runnerMissiles?.updateVisuals();
    this.#enemyMissiles?.updateVisuals();
    this.#impacts.update(dt, camera);
  }

  prepareCourse() {
    this.#enemies.prepareCourse();
    if (this.#enemyMissiles) return;
    this.#enemyMissiles = new Projectiles({
      capacity: 5, colour: '#ff8d45', radius: 1.35, length: 23, name: 'enemy-missiles',
    });
    this.#group.add(this.#enemyMissiles.mesh);
  }

  /** Step the weapons shared by practice and the live course. */
  updateRunner(dt, player, missile, combatActive) {
    this.#grace = Math.max(0, this.#grace - dt);
    this.#underFire = Math.max(0, this.#underFire - dt);
    if (combatActive) {
      this.#spawnCourseWave(player);
      this.#enemies.updateCourse(dt, player);
    }
    this.#firePlayerGun(dt, player, NOSE);
    const launched = missile && this.#launchCourseMissile(dt, player);
    this.#runnerMissiles?.update(dt);
    this.#playerShots.update(dt);
    if (combatActive) {
      this.#resolvePlayerShots(this.#playerShots, true);
      if (this.#runnerMissiles) this.#resolvePlayerShots(this.#runnerMissiles, true);
      this.#fireCourseAttacks(player);
      this.#enemyShots.update(dt);
      this.#enemyMissiles.update(dt);
      this.#resolveCourseAttacks(player, this.#enemyShots, 'gunfire', 5.5);
      if (!this.#ended) this.#resolveCourseAttacks(player, this.#enemyMissiles, 'missile', 6.5);
    }
    return launched;
  }

  #spawnCourseWave(player) {
    if (player.distance < this.#nextEncounter.distance) return;
    const { role, side, attack, count, range, speed } = this.#nextEncounter;
    if (role === 'boss') {
      if (this.#enemies.spawnBoss(player, this.#bossEncounters)) this.#bossEncounters += 1;
    } else {
      const opening = this.#encounterSegment === 0;
      const lane = opening ? 1 : player.lane;
      const height = opening ? 0 : player.heightBand;
      this.#enemies.spawnCourse(player, { role, lane, height, side, attack, range, speed });
      const wingLanes = [0, -side, side].filter((candidate) => candidate !== lane);
      for (let wing = 0; wing < count - 1; wing += 1) {
        const wingRole = wing === 1 && role === 'fighter' ? 'drone' : 'fighter';
        this.#enemies.spawnCourse(player, {
          role: wingRole, lane: wingLanes[wing], height, side: -side,
          attack: null, range: 254 + wing * 4, speed: 36,
        });
      }
    }
    do {
      this.#encounterSegment += 1;
      this.#nextEncounter = runnerEncounter(this.#encounterSegment);
    } while (!this.#nextEncounter);
  }

  #launchCourseMissile(dt, player) {
    if (!this.#runnerMissiles) {
      this.#runnerMissiles = new Projectiles({
        capacity: 3, colour: '#86deff', name: 'runner-missiles', radius: 0.68, length: 15,
      });
      this.#group.add(this.#runnerMissiles.mesh);
    }
    _origin.copy(player.position).addScaledVector(NOSE, MUZZLE_FORWARD);
    const speed = player.speed + 330;
    const target = this.aimCourseTarget(player.position, true);
    if (target) {
      _velocity.subVectors(target.position, target.previousPosition).multiplyScalar(1 / dt);
      aimDirection(_origin, target.position, _velocity, speed, _direction);
    } else _direction.copy(NOSE);
    const shot = this.#runnerMissiles.fire(_origin, _direction, speed, 1.6);
    if (!shot) return false;
    shot.damageScale = 4;
    this.#shotsFired += 1;
    this.#emit('fire', true);
    this.#impacts.spawn(_origin, { size: 5, colour: '#cdf4ff', life: 0.15, growth: 1.6 });
    return true;
  }

  #fireCourseAttacks(player) {
    for (const enemy of this.#enemies.active) {
      if (enemy.type === RUNNER_BOSS) {
        const volley = BOSS_VOLLEYS[enemy.courseRounds];
        if (!volley || enemy.age < volley.warningAt) continue;
        enemy.courseLockedHeight ??= player.heightBand;
        if (enemy.age < volley.fireAt) continue;
        const attack = volley.kind === 'cannon' ? RUNNER_ATTACKS.burst : RUNNER_ATTACKS.missile;
        for (const lane of volley.lanes) this.#launchCourseAttack(enemy, volley.kind, attack, lane, enemy.courseLockedHeight);
        enemy.courseRounds += 1;
        enemy.courseLockedHeight = null;
        continue;
      }
      const kind = enemy.courseAttack;
      if (!kind) continue;
      const attack = RUNNER_ATTACKS[kind];
      if (enemy.courseRounds >= attack.count || enemy.age < attack.fireAt + enemy.courseRounds * attack.interval) continue;
      enemy.courseRounds += 1;
      this.#launchCourseAttack(enemy, kind, attack, enemy.courseLane, enemy.courseHeight);
    }
  }

  #launchCourseAttack(enemy, kind, attack, lane, height) {
    _origin.set(lane * RUNNER.laneSpacing, FLIGHT.startAltitude + height * RUNNER.heightSpacing, enemy.position.z + MUZZLE_FORWARD);
    const pool = kind === 'missile' ? this.#enemyMissiles : this.#enemyShots;
    const shot = pool.fire(_origin, INCOMING, attack.speed, 1.3);
    if (!shot) return;
    shot.courseLane = lane;
    shot.courseHeight = height;
    shot.courseDamage = attack.damage;
    this.#enemyShotsFired += 1;
    if (kind === 'missile') this.#enemyMissilesFired += 1;
    if (this.#underFire <= 0) this.#emit('underFire');
    this.#underFire = 0.55;
    this.#impacts.spawn(_origin, { size: 5.8, colour: kind === 'missile' ? '#ff965f' : '#ff5076', life: 0.14, growth: 0.9 });
  }

  #resolveCourseAttacks(player, projectiles, source, radius) {
    for (let i = projectiles.active.length - 1; i >= 0; i -= 1) {
      const shot = projectiles.active[i];
      const result = movingHit(shot, player.previousPosition, player.position, radius);
      if (result.hit) {
        _point.lerpVectors(shot.previous, shot.position, result.t);
        projectiles.release(shot);
        this.#hurt(shot.courseDamage, source, _point);
        if (this.#ended) return;
      } else if (shot.position.z > player.position.z + 20) projectiles.release(shot);
    }
  }

  courseThreat(playerPosition) {
    for (const kind of ['missile', 'cannon']) {
      const projectiles = kind === 'missile' ? this.#enemyMissiles : this.#enemyShots;
      let lanes = 0;
      let height = 0;
      for (const shot of projectiles?.active ?? []) {
        if (shot.position.z > playerPosition.z) continue;
        lanes |= 1 << (shot.courseLane + 1);
        height = shot.courseHeight;
      }
      if (lanes) return { kind, lanes, height, incoming: true };
    }
    for (const enemy of this.#enemies.active) {
      if (enemy.type === RUNNER_BOSS) {
        const volley = BOSS_VOLLEYS[enemy.courseRounds];
        if (volley && enemy.courseLockedHeight !== null) {
          const lanes = volley.lanes.reduce((mask, lane) => mask | (1 << (lane + 1)), 0);
          return { kind: volley.kind, lanes, height: enemy.courseLockedHeight, incoming: false };
        }
      }
      const kind = enemy.courseAttack;
      if (kind && enemy.age >= RUNNER_ATTACKS[kind].warningAt && enemy.courseRounds === 0) {
        return { kind: kind === 'missile' ? 'missile' : 'cannon', lanes: 1 << (enemy.courseLane + 1), height: enemy.courseHeight, incoming: false };
      }
    }
    return null;
  }

  hitCourseHazard(kind, position) {
    const damage = kind === 'storm' ? 24 : this.#config.obstacles.damage;
    this.#hurt(damage, kind, position);
  }

  shiftCourse(offset) {
    this.#playerShots.shiftCourse(offset);
    this.#runnerMissiles?.shiftCourse(offset);
    this.#enemyShots.shiftCourse(offset);
    this.#enemyMissiles?.shiftCourse(offset);
    this.#enemies.shiftCourse(offset);
    this.#impacts.shiftCourse(offset);
  }

  /**
   * The gun. Held down it fires at its own cadence, so the trigger is one control rather
   * than a stream of button events.
   */
  #firePlayerGun(dt, player, courseDirection = null) {
    this.#cooldown -= dt;
    if (!player.input?.fire || this.#cooldown > 0) return;

    const gun = this.#config.gun;
    this.#cooldown = gun.cooldown * (this.#weapon?.cooldownScale ?? 1);
    this.#shotsFired += 1;

    const forward = courseDirection ?? player.forward;
    _origin.copy(player.position).addScaledVector(forward, MUZZLE_FORWARD);
    const target = courseDirection ? this.aimCourseTarget(player.position) : this.aimTarget(player.position, forward);
    const speed = gun.speed + player.speed;
    if (target) {
      _velocity.subVectors(target.position, target.previousPosition).multiplyScalar(1 / dt);
      aimDirection(_origin, target.position, _velocity, speed, _direction);
    } else {
      _direction.copy(forward);
    }
    this.#scatter(gun.spread);
    // The shot inherits the aircraft's own speed: flying fast makes the gun hit harder,
    // which is both true and satisfying.
    const shot = this.#playerShots.fire(
      _origin,
      _direction,
      speed,
      gun.lifespan,
      this.#tracerScale,
    );
    if (!shot) return;

    // The round keeps the power it was fired with, even if the power-up expires while it is
    // still in the air. Ammunition is loaded at the muzzle, not at the target.
    shot.damageScale = this.#damageScale * (this.#weapon?.damageScale ?? 1);
    this.#emit('fire', this.#specialAmmo);

    this.#impacts.spawn(_origin, {
      size: this.#specialAmmo ? 3.4 : 2.2,
      colour: this.#specialAmmo ? '#cdf4ff' : '#fff0c0',
      life: 0.08,
      growth: 0.5,
    });
  }

  /** The target closest to the nose inside the cannon's short assist cone. */
  aimTarget(position, forward) {
    const gun = this.#config.gun;
    let target = null;
    let bestDot = gun.assistDot;
    for (const enemy of this.#enemies.active) {
      _targetOffset.subVectors(enemy.position, position);
      const rangeSquared = _targetOffset.lengthSq();
      if (rangeSquared > gun.assistRange ** 2 || rangeSquared < 1) continue;
      const dot = _targetOffset.dot(forward) / Math.sqrt(rangeSquared);
      if (dot > bestDot) {
        target = enemy;
        bestDot = dot;
      }
    }
    return target;
  }

  /** The cannon assists in the current lane. Missiles can also engage an adjacent target. */
  aimCourseTarget(position, missile = false) {
    let closest = null;
    let distance = 340;
    for (const enemy of this.#enemies.active) {
      const ahead = position.z - enemy.position.z;
      if (ahead < 14 || ahead >= distance) continue;
      const boss = enemy.type === RUNNER_BOSS;
      if (Math.abs(position.x - enemy.position.x) > (boss ? 31 : missile ? 28 : 10.4)) continue;
      if (Math.abs(position.y - enemy.position.y) > (boss ? 21 : missile ? 17 : 8.3)) continue;
      closest = enemy;
      distance = ahead;
    }
    return closest;
  }

  /** Hostiles fire visible bursts when their nose is roughly pointed at the player. */
  #fireEnemyGuns(dt, player, difficulty) {
    const gun = this.#config.enemyGun;
    const cooldown = gun.cooldown / Math.max(0.05, difficulty.fireRate);

    for (const enemy of this.#enemies.active) {
      enemy.fireCooldown -= dt;
      if (enemy.fireCooldown > 0) continue;

      _targetOffset.subVectors(player.position, enemy.position);
      const range = _targetOffset.length();
      enemy.fireCooldown = 0.2;
      if (range > gun.maxRange || range < 55) continue;
      _direction.copy(NOSE).applyQuaternion(enemy.model.quaternion);
      if (_targetOffset.dot(_direction) / range < 0.58) continue;

      if (enemy.burstRemaining === 0) enemy.burstRemaining = gun.burstSize;
      enemy.burstRemaining -= 1;
      enemy.fireCooldown = enemy.burstRemaining > 0
        ? gun.burstGap
        : cooldown * (0.8 + this.#random() * 0.45);
      _origin.copy(enemy.position).addScaledVector(_direction, MUZZLE_FORWARD);
      _velocity.copy(player.forward).multiplyScalar(player.speed);
      aimDirection(_origin, player.position, _velocity, gun.speed, _direction);
      this.#scatter(this.#enemyShotsFired === 0 ? gun.spread * 0.2 : gun.spread);

      if (this.#enemyShots.fire(_origin, _direction, gun.speed, gun.lifespan)) {
        this.#enemyShotsFired += 1;
        if (this.#underFire <= 0) this.#emit('underFire');
        this.#underFire = 1.6;
        this.#impacts.spawn(_origin, { size: 4.5, colour: '#ff5076', life: 0.12, growth: 0.8 });
      }
    }
  }

  #scatter(spread) {
    _spread.set(
      (this.#random() - 0.5) * spread * 2,
      (this.#random() - 0.5) * spread * 2,
      (this.#random() - 0.5) * spread * 2,
    );
    _direction.add(_spread).normalize();
  }

  /**
   * Player shots against enemies.
   *
   * The test is against the segment each shot swept during the step, not against its
   * position: at 640 m/s a shot covers more than ten metres per step, and a point test
   * against a nine-metre aircraft would miss most of the shots that should have landed.
   */
  #resolvePlayerShots(projectiles = this.#playerShots, relative = false) {
    const shots = projectiles.active;

    for (let i = shots.length - 1; i >= 0; i -= 1) {
      const shot = shots[i];
      let hitEnemy = null;
      let hitT = Infinity;

      for (const enemy of this.#enemies.active) {
        const result = relative
          ? movingHit(shot, enemy.previousPosition, enemy.position, enemy.radius)
          : sweptSphereHit(shot.previous, shot.position, enemy.position, enemy.radius);
        if (result.hit && result.t < hitT) {
          hitEnemy = enemy;
          hitT = result.t;
          if (!relative) break;
        }
      }

      if (!hitEnemy) continue;

      // The shot is handed back before the damage is applied, so it cannot hit anything
      // else: one shot, one hit.
      const from = shot.previous;
      const to = shot.position;
      const damage = this.#config.gun.damage * (shot.damageScale ?? 1);
      projectiles.release(shot);
      _point.lerpVectors(from, to, hitT);
      this.#hitEnemy(hitEnemy, damage, _point);
    }
  }

  /** Everything that can hurt the player, in one pass. */
  #resolvePlayerHits(player) {
    const shots = this.#enemyShots.active;
    for (let i = shots.length - 1; i >= 0; i -= 1) {
      const shot = shots[i];
      const result = sweptSphereHit(shot.previous, shot.position, player.position, PLAYER_RADIUS);
      if (!result.hit) continue;

      const from = shot.previous;
      const to = shot.position;
      this.#enemyShots.release(shot);
      _point.lerpVectors(from, to, result.t);
      this.#hurt(this.#config.enemyGun.damage, 'gunfire', _point);
    }

    // Flying into an enemy wrecks it, but it is not a kill: the player did not shoot it,
    // and crediting it would let a player farm the scoreboard by ramming.
    const enemies = this.#enemies.active;
    for (let i = enemies.length - 1; i >= 0; i -= 1) {
      const enemy = enemies[i];
      if (!spheresOverlap(player.position, enemy.position, PLAYER_RADIUS, enemy.radius)) continue;
      this.#wreckEnemy(enemy);
      this.#hurt(this.#config.enemies.ramDamage, 'collision', enemy.position);
    }

    // Hazards burst on contact, so the same one can never be hit twice.
    const obstacles = this.#obstacles.active;
    for (let i = obstacles.length - 1; i >= 0; i -= 1) {
      const obstacle = obstacles[i];
      if (!spheresOverlap(player.position, obstacle.position, PLAYER_RADIUS, obstacle.radius)) continue;
      const position = obstacle.position;
      this.#obstacles.release(obstacle);
      this.#impacts.spawn(position, {
        size: obstacle.radius * 1.3,
        colour: '#ffb27a',
        life: 0.45,
        growth: 2.2,
      });
      this.#hurt(this.#config.obstacles.damage, 'obstacle', position);
    }
  }

  /** A shot landing. */
  #hitEnemy(enemy, amount, point) {
    if (!enemy.active) return;
    this.#hits += 1;
    enemy.integrity -= amount;
    this.#impacts.spawn(point, { size: 3.2, colour: '#ffd9a0', life: 0.18, growth: 2.2 });
    this.#emit('hit', { enemy, point });

    if (enemy.integrity <= 0) this.#killEnemy(enemy, point);
  }

  /**
   * A kill: the reward and the removal happen in the same call, and a removed enemy is
   * inactive, so no sequence of events can score the same enemy twice.
   */
  #killEnemy(enemy, point) {
    if (!enemy.active) return;

    this.#kills += 1;
    this.#lastKill = enemy.type.name;
    const boss = enemy.type === RUNNER_BOSS;
    this.#lastKillCoins = boss ? BOSS_KILL_COINS : RUNNER_KILL_COINS;
    this.#score += boss ? BOSS_KILL_SCORE : this.#config.enemies.scorePerKill;
    if (boss) this.#bossesDefeated += 1;
    const position = enemy.position;
    this.#enemies.release(enemy);

    this.#impacts.spawn(position, {
      size: enemy.radius * 1.8,
      colour: '#ffb066',
      life: 0.5,
      growth: 2.6,
    });
    this.#impacts.spawn(position, {
      size: enemy.radius * 1.1,
      colour: '#fff4d0',
      life: 0.26,
      growth: 1.8,
    });
    this.#emit('kill', { enemy, point, position, kills: this.#kills, score: this.#score, coins: this.#lastKillCoins, boss });
  }

  /** A collision: the enemy comes apart, but nobody is credited with it. */
  #wreckEnemy(enemy) {
    if (!enemy.active) return;
    const position = enemy.position;
    this.#enemies.release(enemy);
    this.#impacts.spawn(position, {
      size: enemy.radius * 1.6,
      colour: '#ff9a6a',
      life: 0.45,
      growth: 2.4,
    });
    this.#emit('wreck', { enemy, position });
  }

  /**
   * Take damage, at most once per grace window.
   *
   * The grace window stops a single pass through one hazard emptying the hull in a handful
   * of frames, and it is the second half of the answer to "a single collision must not
   * trigger two game overs" — the first half is `#ended`.
   */
  #hurt(amount, source, point) {
    if (this.#ended || this.#grace > 0) return;

    this.#grace = this.#config.hull.grace;
    this.#hull = Math.max(0, this.#hull - amount);
    this.#lastDamageSource = source;
    this.#impacts.spawn(point ?? _point, { size: 5, colour: '#ff8a5a', life: 0.3, growth: 1.8 });
    this.#emit('damage', { amount, hull: this.#hull, source });

    if (this.#hull > 0) return;
    this.#ended = true;
    this.#emit('destroyed', { source, hull: 0, kills: this.#kills, score: this.#score });
  }

  /** Everything the HUD and the results screen read. */
  telemetry() {
    const boss = this.#enemies.active.find((enemy) => enemy.type === RUNNER_BOSS);
    return {
      /** How far up the difficulty ramp the run is, 0–1. */
      difficulty: this.#level,
      hull: this.#hull,
      hullMax: this.#hullMax,
      kills: this.#kills,
      score: this.#score,
      shotsFired: this.#shotsFired,
      shotsHit: this.#hits,
      accuracy: this.#shotsFired === 0 ? 0 : this.#hits / this.#shotsFired,
      enemies: this.#enemies.activeCount,
      enemyCapacity: this.#enemies.capacity,
      obstacles: this.#obstacles.activeCount,
      obstacleCapacity: this.#obstacles.capacity,
      playerShots: this.#playerShots.activeCount,
      enemyShots: this.#enemyShots.activeCount + (this.#enemyMissiles?.activeCount ?? 0),
      enemyShotsFired: this.#enemyShotsFired,
      enemyMissilesFired: this.#enemyMissilesFired,
      lastDamageSource: this.#lastDamageSource,
      underFire: this.#underFire > 0,
      lastKill: this.#lastKill,
      lastKillCoins: this.#lastKillCoins,
      bossesDefeated: this.#bossesDefeated,
      courseBoss: boss ? { name: RUNNER_BOSS.name, hull: boss.integrity, maxHull: boss.maxIntegrity } : null,
      impacts: this.#impacts.activeCount,
      ended: this.#ended,
      specialAmmo: this.#specialAmmo,
    };
  }

  on(event, listener) {
    if (!this.#listeners.has(event)) this.#listeners.set(event, new Set());
    this.#listeners.get(event).add(listener);
    return () => this.#listeners.get(event)?.delete(listener);
  }

  #emit(event, payload) {
    for (const listener of this.#listeners.get(event) ?? []) {
      try {
        listener(payload);
      } catch (error) {
        console.error(`[SkyCombat] combat listener for "${event}" failed`, error);
      }
    }
  }

  dispose() {
    this.#enemies.dispose();
    this.#obstacles.dispose();
    this.#playerShots.dispose();
    this.#runnerMissiles?.dispose();
    this.#enemyShots.dispose();
    this.#enemyMissiles?.dispose();
    this.#impacts.dispose();
    this.#listeners.clear();
    this.#group.clear();
  }
}
