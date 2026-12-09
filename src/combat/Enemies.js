/**
 * Sky Combat — the enemy aircraft.
 *
 * A fixed pool of enemy slots. Each slot owns a model built once at start-up, and spawning
 * is switching it on and pointing it somewhere: nothing is created or destroyed while the
 * game runs.
 *
 * Enemies fly patterns rather than a flight model (see `combat/motion.js`). They steer
 * toward a target heading at a fixed rate, bank into the turn, and are recycled once they
 * are far enough behind the player that nothing about them can be seen.
 */
import {
  BoxGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Vector2,
  Vector3,
} from 'three';
import { mergeStaticParts } from '../assets/mergeStaticParts.js';
import { buildFighter } from '../assets/models/Fighter.js';
import { createPaintTextureSet } from '../assets/textures.js';
import { ENEMIES } from '../data/enemies.js';
import { RUNNER } from '../aircraft/RunnerController.js';
import { BOUNDS, COMBAT, FLIGHT } from '../game/config.js';
import { clamp, createSeededRandom, radialDistance } from '../game/math.js';
import { PATTERNS, bearingTo, orientationFrom, steerAngle } from './motion.js';
import { Pool } from './Pool.js';
import { ATTACK_DRONE, buildRunnerDrone } from './RunnerDrone.js';
import { BOSS_DURATION } from './runnerWaves.js';
import { chooseSpawnPoint } from './spawn.js';

/** Enemies are seen at range, so their paint maps are half the size of the player's. */
const ENEMY_TEXTURE_SIZE = 512;

/** How far behind the player, or how far away, an enemy is recycled. */
const DESPAWN_BEHIND = 1700;
const DESPAWN_RANGE = 3400;
const DESPAWN_AGE = 45;

const _forward = new Vector3();
const _target = { heading: 0, climb: 0, speed: 1 };
const _bearing = { heading: 0, range: 0, climb: 0 };
export const RUNNER_BOSS = Object.freeze({ id: 'runner-boss', name: 'Storm Carrier' });

export class Enemies {
  #group;
  #pool;
  #prototypes = new Map();
  #disposables = [];
  #random;
  #config;
  #ceiling = 0;
  #bossModel;
  #context = { position: null, forward: null };

  constructor({ scene, preset, config = COMBAT.enemies, seed = 20261 }) {
    this.#config = config;
    this.#random = createSeededRandom(seed);

    this.#group = new Group();
    this.#group.name = 'enemies';

    const capacity = Math.min(config.hardCap, preset.enemies ?? config.hardCap);

    this.#pool = new Pool({
      capacity,
      create: () => ({
        type: ENEMIES[0],
        model: null,
        position: new Vector3(),
        previousPosition: new Vector3(),
        heading: 0,
        climb: 0,
        bank: 0,
        baseHeading: 0,
        phase: 0,
        age: 0,
        integrity: 0,
        fireCooldown: 0,
        burstRemaining: 0,
        breakSide: 1,
        pattern: 'patrol',
        speed: 90,
        turnRate: 0.6,
        radius: config.radius,
      }),
    });

    // One model per slot, cloned from a shared prototype per type so every enemy of a type
    // shares its geometry and its materials.
    for (let i = 0; i < this.#pool.items.length; i += 1) {
      const enemy = this.#pool.items[i];
      const type = ENEMIES[i % ENEMIES.length];
      enemy.type = type;
      enemy.model = this.#prototype(type).clone();
      enemy.flightType = type;
      enemy.flightModel = enemy.model;
      enemy.runnerRole = i % ENEMIES.length === 1 ? 'drone' : 'fighter';
      enemy.model.name = `enemy:${type.id}`;
      enemy.model.scale.setScalar(1.45);
      enemy.model.visible = false;
      this.#group.add(enemy.model);
    }

    this.setPreset(preset);
  }

  get group() {
    return this.#group;
  }

  get active() {
    return this.#pool.active;
  }

  get activeCount() {
    return this.#pool.activeCount;
  }

  get capacity() {
    return this.#pool.capacity;
  }

  /**
   * Put an enemy in the air ahead of the player.
   *
   * @param {{position:object, forward:object, right:object}} player
   * @returns {object|null} the enemy, or null when the pool or the ceiling is full
   */
  spawn(player, opening = false) {
    if (this.#pool.activeCount >= this.#ceiling) return null;

    const enemy = this.#pool.acquire();
    if (!enemy) return null;

    enemy.type = enemy.flightType;
    enemy.model = enemy.flightModel;
    enemy.radius = this.#config.radius;
    const approach = opening ? this.#config.opening : null;
    chooseSpawnPoint(this.#random, player, approach ?? this.#config, enemy.position);
    enemy.previousPosition.copy(enemy.position);

    const bearing = bearingTo(enemy.position, player.position, _bearing);
    enemy.breakSide = this.#random() < 0.5 ? -1 : 1;
    enemy.baseHeading = bearing.heading + (approach ? 0 : enemy.breakSide * (0.38 + this.#random() * 0.44));
    enemy.heading = enemy.baseHeading;
    enemy.climb = approach ? bearing.climb : 0;
    enemy.bank = 0;
    enemy.phase = this.#random() * Math.PI * 2;
    enemy.age = 0;
    enemy.integrity = this.#config.integrity;
    enemy.fireCooldown = approach?.firstShot ?? this.#config.fireInterval * (0.5 + this.#random());
    enemy.burstRemaining = 0;
    enemy.pattern = approach ? 'engage' : enemy.type.pattern;
    enemy.speed = approach?.speed ?? enemy.type.speed;
    enemy.turnRate = approach ? 1.1 : enemy.type.turnRate;

    enemy.model.visible = true;
    enemy.model.position.copy(enemy.position);
    orientationFrom(enemy.heading, enemy.climb, 0, enemy.model.quaternion);

    return enemy;
  }

  prepareCourse() {
    if (this.#prototypes.has(ATTACK_DRONE.id)) return;
    const { model, materials } = buildRunnerDrone();
    this.#prototypes.set(ATTACK_DRONE.id, model);
    this.#disposables.push(...materials);
    const beaconGeometry = new BoxGeometry(3.8, 0.44, 0.65).translate(0, 0.66, -2.9);
    const beaconMaterial = new MeshBasicMaterial({ color: '#ff4f73', toneMapped: false });
    this.#disposables.push(beaconGeometry, beaconMaterial);
    this.#bossModel = this.#prototype(ENEMIES[2]).clone();
    this.#bossModel.name = 'enemy:storm-carrier';
    this.#bossModel.scale.setScalar(3.8);
    this.#bossModel.visible = false;
    const engineGeometry = new BoxGeometry(1.3, 0.65, 0.9);
    const engineMaterial = new MeshBasicMaterial({ color: '#ffa061', toneMapped: false });
    this.#disposables.push(engineGeometry, engineMaterial);
    for (const x of [-4.3, -2.1, 2.1, 4.3]) {
      const engine = new Mesh(engineGeometry, engineMaterial);
      engine.position.set(x, 0.18, 4.4);
      this.#bossModel.add(engine);
    }
    this.#group.add(this.#bossModel);
    for (const enemy of this.#pool.items) {
      if (enemy.runnerRole !== 'drone') {
        enemy.runnerBeacon = new Mesh(beaconGeometry, beaconMaterial);
        enemy.runnerBeacon.visible = false;
        enemy.flightModel.add(enemy.runnerBeacon);
        continue;
      }
      const drone = model.clone();
      drone.name = 'enemy:drone';
      drone.scale.setScalar(1.55);
      drone.visible = false;
      enemy.droneModel = drone;
      this.#group.add(drone);
    }
  }

  spawnCourse(player, { role, lane, height, side, attack, range, speed }) {
    if (this.#pool.activeCount >= this.#ceiling) return null;
    const enemy = this.#pool.acquireMatching((slot) => slot.runnerRole === role);
    if (!enemy) return null;
    const drone = role === 'drone';
    enemy.type = drone ? ATTACK_DRONE : enemy.flightType;
    enemy.model = drone ? enemy.droneModel : enemy.flightModel;
    enemy.radius = drone ? 7.1 : 7.8;
    enemy.integrity = drone ? 68 : this.#config.integrity;
    enemy.speed = speed;
    enemy.age = 0;
    enemy.courseLane = lane;
    enemy.courseHeight = height;
    enemy.courseSide = side;
    enemy.breakSide = side || (lane < 0 ? -1 : 1);
    enemy.courseAttack = attack;
    enemy.courseRounds = 0;
    const altitude = FLIGHT.startAltitude + height * RUNNER.heightSpacing + (side === 0 ? 4.5 : 0);
    enemy.position.set(lane * RUNNER.laneSpacing + side * 64, altitude, player.position.z - range);
    enemy.previousPosition.copy(enemy.position);
    enemy.model.position.copy(enemy.position);
    orientationFrom(Math.PI, 0, 0, enemy.model.quaternion);
    if (enemy.runnerBeacon) enemy.runnerBeacon.visible = true;
    enemy.model.visible = true;
    return enemy;
  }

  spawnBoss(player, index) {
    const enemy = this.#pool.acquireMatching((slot) => slot.runnerRole === 'fighter');
    if (!enemy) return null;
    enemy.type = RUNNER_BOSS;
    enemy.model = this.#bossModel;
    enemy.radius = 17;
    enemy.integrity = 510 + Math.min(index, 4) * 85;
    enemy.maxIntegrity = enemy.integrity;
    enemy.age = 0;
    enemy.courseAttack = null;
    enemy.courseRounds = 0;
    enemy.courseLockedHeight = null;
    enemy.position.set(0, FLIGHT.startAltitude + 6, player.position.z - 210);
    enemy.previousPosition.copy(enemy.position);
    enemy.model.position.copy(enemy.position);
    orientationFrom(0, 0, 0, enemy.model.quaternion);
    enemy.model.visible = true;
    return enemy;
  }

  updateCourse(dt, player) {
    this.#pool.forEachActive((enemy) => {
      enemy.previousPosition.copy(enemy.position);
      enemy.age += dt;
      if (enemy.type === RUNNER_BOSS) {
        const retreat = Math.max(0, enemy.age - 5.18);
        const range = 131 + 79 * Math.exp(-enemy.age * 1.4) + 680 * retreat * retreat;
        enemy.position.set(Math.sin(enemy.age * 1.8) * 4, FLIGHT.startAltitude + 6, player.position.z - range);
        orientationFrom(0, retreat * 0.48, Math.sin(enemy.age * 1.8) * 0.13, enemy.model.quaternion);
        enemy.model.position.copy(enemy.position);
        if (enemy.age >= BOSS_DURATION) this.release(enemy);
        return;
      }
      const approach = Math.min(1, enemy.age / 0.68);
      const entry = 1 - approach * approach * (3 - 2 * approach);
      const exit = Math.max(0, enemy.age - (enemy.courseSide === 0 ? 1.08 : 1.27));
      enemy.position.x = enemy.courseLane * RUNNER.laneSpacing + enemy.courseSide * entry * 64 + enemy.breakSide * exit * exit * 96;
      enemy.position.z += enemy.speed * dt;
      const lateral = (enemy.position.x - enemy.previousPosition.x) / dt;
      const heading = Math.PI - Math.atan(lateral / 95);
      orientationFrom(heading, 0, clamp(lateral / 280, -0.65, 0.65), enemy.model.quaternion);
      enemy.model.position.copy(enemy.position);
      if (enemy.age >= 2.35 || player.position.z - enemy.position.z < -35) this.release(enemy);
    });
  }

  shiftCourse(offset) {
    for (const enemy of this.#pool.active) {
      enemy.position.z += offset;
      enemy.previousPosition.z += offset;
      enemy.model.position.z += offset;
    }
  }

  /** Take an enemy out of the world. */
  release(enemy) {
    if (!enemy?.active) return;
    enemy.model.visible = false;
    if (enemy.runnerBeacon) enemy.runnerBeacon.visible = false;
    this.#pool.release(enemy);
  }

  releaseAll() {
    for (let i = this.#pool.active.length - 1; i >= 0; i -= 1) this.release(this.#pool.active[i]);
  }

  /**
   * Fly every enemy one step.
   *
   * @param {number} dt seconds
   * @param {object} player the player's controller, for position and heading
   * @param {number} speedScale the difficulty ramp's multiplier
   */
  update(dt, player, speedScale = 1) {
    const context = this.#context;
    context.position = player.position;
    context.forward = player.forward;

    this.#pool.forEachActive((enemy) => {
      enemy.previousPosition.copy(enemy.position);
      enemy.age += dt;

      const pattern = PATTERNS[enemy.pattern] ?? PATTERNS.patrol;
      pattern(enemy, context, _target);

      const before = enemy.heading;
      enemy.heading = steerAngle(enemy.heading, _target.heading, enemy.turnRate, dt);
      enemy.climb = steerAngle(enemy.climb, _target.climb, enemy.turnRate * 0.55, dt);

      // Bank into the turn: a flat aircraft sliding sideways reads as broken, and this
      // costs one subtraction.
      const turn = clamp(((enemy.heading - before) / Math.max(1e-4, dt)) * 0.5, -0.9, 0.9);
      enemy.bank += (turn - enemy.bank) * Math.min(1, dt * 4);

      orientationFrom(enemy.heading, enemy.climb, enemy.bank, enemy.model.quaternion);
      _forward.set(0, 0, -1).applyQuaternion(enemy.model.quaternion);
      enemy.position.addScaledVector(_forward, enemy.speed * speedScale * dt);

      // Keep them inside the arena the player cannot leave, and inside the altitude band.
      const radius = radialDistance(enemy.position.x, enemy.position.z);
      if (radius > BOUNDS.softRadius) {
        const pull = BOUNDS.softRadius / radius;
        enemy.position.x *= pull;
        enemy.position.z *= pull;
      }
      enemy.position.y = clamp(enemy.position.y, BOUNDS.minAltitude, BOUNDS.maxAltitude);

      enemy.model.position.copy(enemy.position);

      if (this.#shouldDespawn(enemy, player)) this.release(enemy);
    });
  }

  /** Is this enemy past the point where it can matter? */
  #shouldDespawn(enemy, player) {
    if (enemy.age > DESPAWN_AGE) return true;

    const dx = enemy.position.x - player.position.x;
    const dy = enemy.position.y - player.position.y;
    const dz = enemy.position.z - player.position.z;
    if (dx * dx + dy * dy + dz * dz > DESPAWN_RANGE * DESPAWN_RANGE) return true;

    const ahead = dx * player.forward.x + dz * player.forward.z;
    return ahead < -DESPAWN_BEHIND;
  }

  dispose() {
    for (const prototype of this.#prototypes.values()) {
      prototype.traverse((child) => child.geometry?.dispose());
    }
    this.#prototypes.clear();
    for (const disposable of this.#disposables) disposable?.dispose?.();
    this.#disposables.length = 0;
    this.#group.clear();
  }

  /** The quality tier's ceiling on how many enemies may be alive at once. */
  setPreset(preset) {
    this.#ceiling = Math.min(this.#pool.capacity, preset.enemies ?? this.#pool.capacity);
  }

  /** Build (once per type) a merged model and the materials it shares. */
  #prototype(type) {
    let prototype = this.#prototypes.get(type.id);
    if (prototype) return prototype;

    const materials = this.#createMaterials(type);
    const built = buildFighter({ ...type.shape, name: `enemy:${type.id}` }, materials);
    prototype = mergeStaticParts(built);
    prototype.userData = {};
    this.#prototypes.set(type.id, prototype);
    return prototype;
  }

  /** A small, cheap material set: one painted surface plus the dark and glowing parts. */
  #createMaterials(type) {
    const paint = createPaintTextureSet(type.livery, {
      seed: 500 + type.id.length * 17,
      markings: false,
      size: ENEMY_TEXTURE_SIZE,
    });
    for (const texture of Object.values(paint)) this.#disposables.push(texture);

    const painted = new MeshPhysicalMaterial({
      map: paint.map,
      roughnessMap: paint.roughnessMap,
      normalMap: paint.normalMap,
      normalScale: new Vector2(0.4, 0.4),
      metalness: 0.14,
      roughness: 0.6,
      clearcoat: 0.22,
      clearcoatRoughness: 0.35,
      envMapIntensity: 0.85,
    });

    const dark = new MeshStandardMaterial({
      color: new Color(type.livery.dark),
      metalness: 0.3,
      roughness: 0.6,
      envMapIntensity: 0.7,
    });

    const glass = new MeshPhysicalMaterial({
      color: new Color(type.livery.glass),
      metalness: 0.1,
      roughness: 0.1,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.1,
    });

    const nozzleGlow = new MeshStandardMaterial({
      color: new Color('#241512'),
      emissive: new Color(type.livery.accent),
      emissiveIntensity: 0.9,
      metalness: 0.8,
      roughness: 0.5,
    });

    /*
     * The hull and wings share their paint. The hostile lights use the existing
     * emissive material, making the silhouette easier to recognize at range.
     */
    this.#disposables.push(painted, dark, glass, nozzleGlow);
    return {
      fuselage: painted,
      skin: painted,
      dark,
      trim: dark,
      navRed: nozzleGlow,
      navGreen: nozzleGlow,
      navWhite: nozzleGlow,
      glass,
      nozzleGlow,
    };
}

  }
