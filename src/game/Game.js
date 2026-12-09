/**
 * Sky Combat — the game.
 *
 * Owns the renderer, the scene, the systems and the loop. The simulation runs on
 * a fixed step so behaviour is identical on every device, while rendering happens
 * once per animation frame. The camera reads the aircraft after the simulation has
 * been stepped, so it never lags a frame behind.
 *
 * A run is the whole of a flight: the menu backdrop, the flight, the pause and the summary.
 * The rules it follows live in `run/` (distance, fuel, pickups, the local record) and in
 * `combat/difficulty.js` (the ramp), and never in here; this class is where those rules meet
 * the loop, the scene and the state machine, and where the run ends exactly once.
 */
import {
  ACESFilmicToneMapping,
  Color,
  Fog,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import { AircraftFactory } from '../aircraft/AircraftFactory.js';
import { AircraftPreview } from '../aircraft/AircraftPreview.js';
import { PlayerAircraft } from '../aircraft/PlayerAircraft.js';
import { RunnerController } from '../aircraft/RunnerController.js';
import { Combat } from '../combat/Combat.js';
import { RUNNER_BOSS } from '../combat/Enemies.js';
import { AIRCRAFT } from '../data/aircraft.js';
import { WEAPONS } from '../data/weapons.js';
import { flightReward, PilotProfile } from '../progression/PilotProfile.js';
import { DEFAULT_ZONE_ID, getZone, zoneForDistance, ZONE_LEG_METRES } from '../data/zones.js';
import { Pickups } from '../run/Pickups.js';
import { COURSE_REBASE } from '../run/courseLayout.js';
import { RunState } from '../run/RunState.js';
import { addFuel, isFuelEmpty } from '../run/fuel.js';
import { readBestDistance, recordBestDistance, resolveStorage, RUNNER_BEST_DISTANCE_KEY } from '../run/progress.js';
import { runnerMilestone, RUNNER_MILESTONE_METRES, runnerScore, runnerTier } from '../run/runnerProgress.js';
import { CameraController } from '../scene/CameraController.js';
import { Clouds } from '../scene/Clouds.js';
import { DistantRidge } from '../scene/DistantRidge.js';
import { Lighting } from '../scene/Lighting.js';
import { PracticeCourse } from '../scene/PracticeCourse.js';
import { RunnerCourse } from '../scene/RunnerCourse.js';
import { Sky } from '../scene/Sky.js';
import { Terrain } from '../scene/Terrain.js';
import { World } from '../scene/World.js';
import { ZoneDirector } from '../scene/ZoneDirector.js';
import { PRESETS, QualityManager, pickTier, readDeviceMetrics } from '../systems/QualityManager.js';
import { RUN, DEMO_FLIGHT, RENDER } from './config.js';
import { GameState, STATES } from './GameState.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const RUNNER_MISSILE_CAPACITY = 3;
const COURSE_FORWARD = new Vector3(0, 0, -1);

/** Controls centred, for the glide after a run ends. */
const COAST_INPUT = Object.freeze({
  pitch: 0,
  roll: 0,
  yaw: 0,
  throttle: 0.5,
  boost: false,
  fire: false,
});

export class Game {
  /** Bound listener handles, declared here because they are assigned in a method. */
  #onResize;
  #onVisibility;
  /** Unsubscribes the keyboard pause action. */
  #unsubscribeInput = null;
  #unsubscribeRunner = null;
  #flightController = null;
  #runnerMode = null;
  #runnerBest = 0;
  #runnerMilestone = 0;
  #milestoneNotice = null;
  #missiles = 0;
  #cannonPressed = false;
  #missilePressed = false;
  /**
   * A finished run's numbers, frozen at the moment it ended.
   *
   * The wreck keeps flying while the summary is on screen, and so its odometer would keep
   * climbing; the run's distance is the distance it had when it ended, not the distance the
   * camera watched afterwards. `null` while no run has ended since the last start.
   */
  #summary = null;
  #panelReturn = null;
  #aircraftById = new Map();
  #aircraftLoading = new Map();
  #preview = null;
  #disposed = false;
  #loadoutVisit = 0;
  #queuedStart = null;
  #banking = false;
  #nextZoneAt = ZONE_LEG_METRES;
  #manualZone = false;

  constructor({ canvas, input = null, storage = resolveStorage() }) {
    this.canvas = canvas;
    /** The control source. The menu backdrop flies itself, so this may be absent. */
    this.input = input;
    /**
     * Where the local best distance is kept. `null` when the browser has no usable store, in
     * which case the record simply lives for the session (`src/run/progress.js`).
     */
    this.storage = storage;
    this.profile = new PilotProfile(storage);
    /** The best distance this browser has flown, loaded at boot and banked at every run end. */
    this.bestDistance = 0;
    this.state = new GameState(STATES.BOOT);
    this.listeners = new Map();
    this.accumulator = 0;
    this.demoTime = 0;
    this.frameCount = 0;
    this.frameMs = 0;
    this.lastTime = 0;
    this.started = false;
    /** While true the aircraft flies the scripted Stage 2 sortie. */
    this.demo = true;
    /** When set, replaces the chase camera. Used by the cover renderer. */
    this.cameraOverride = null;
  }

  /** Take manual control of the camera, or pass null to hand it back to the rig. */
  setCameraOverride(handler) {
    this.cameraOverride = handler;
  }

  get runnerMode() {
    return this.#runnerMode;
  }

  runnerCommand(command, direction) {
    if (!this.#runnerMode || !this.state.is(STATES.FLYING)) return;
    if (command === 'fire') this.#cannonPressed = true;
    else if (command === 'missile') this.#missilePressed = true;
    else this.aircraft.controller.move(command, direction);
  }

  /** Build the renderer, the scene and the aircraft. Throws when WebGL is missing. */
  async init() {
    this.state.set(STATES.LOADING);

    // Preserve the best distance from earlier builds independently of the pilot profile.
    this.bestDistance = readBestDistance(this.storage);
    this.#runnerBest = readBestDistance(this.storage, RUNNER_BEST_DISTANCE_KEY);

    const metrics = readDeviceMetrics();
    if (!metrics.webgl) {
      throw new Error('WebGL is not available in this browser');
    }

    const tier = pickTier(metrics);
    const preset = PRESETS[tier];
    const zone = getZone(DEFAULT_ZONE_ID);
    this.zone = zone;

    this.renderer = new WebGLRenderer({
      canvas: this.canvas,
      antialias: preset.antialias,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = zone.exposure;
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.shadowMap.enabled = preset.shadows;
    this.renderer.shadowMap.type = PCFSoftShadowMap;

    this.quality = new QualityManager(this.renderer, { metrics, forcedTier: tier });
    this.quality.resize();

    this.scene = new Scene();
    this.scene.background = new Color(zone.sky.horizon);
    this.scene.fog = new Fog(new Color(zone.fog.color), zone.fog.near, zone.fog.far);

    this.camera = new PerspectiveCamera(RENDER.fov, this.#aspect(), RENDER.near, RENDER.far);
    this.camera.position.set(0, 430, 20);

    this.sky = new Sky(this.renderer, zone, { environmentSize: tier === 'low' ? 128 : 256 });
    this.scene.add(this.sky.mesh);

    this.lighting = new Lighting(zone, this.quality.preset);
    this.scene.add(this.lighting.group);

    this.world = new World(zone, this.quality.preset);
    this.scene.add(this.world.group);

    // The atmosphere and the land. Both recycle a fixed pool of objects around the
    // aircraft rather than growing, so flying for an hour costs the same as flying for
    // a minute.
    this.clouds = new Clouds(zone, this.quality.preset);
    this.scene.add(this.clouds.group);

    this.terrain = new Terrain(zone, this.quality.preset);
    this.scene.add(this.terrain.group);

    // The horizon band: the land beyond the play area, which is what stops the world
    // being a flat line where the water meets the sky.
    this.ridge = new DistantRidge(zone, this.quality.preset);
    this.scene.add(this.ridge.group);

    /*
     * One place that decides which zone is on show and blends the move between them. The
     * modules above already know how to dress themselves for a zone; the director is what
     * hands them a blended one while a transition runs.
     */
    this.zones = new ZoneDirector(
      {
        sky: this.sky,
        world: this.world,
        lighting: this.lighting,
        clouds: this.clouds,
        terrain: this.terrain,
        ridge: this.ridge,
        renderer: this.renderer,
        scene: this.scene,
        zone,
      },
      { preset: this.quality.preset },
    );

    // The fight. Everything it owns is pooled, and it runs on the fixed step, so pausing
    // the game pauses all of it without it knowing anything about pausing.
    this.combat = new Combat({ preset: this.quality.preset });
    this.scene.add(this.combat.group);
    this.combat.on('destroyed', (payload) => this.#onDestroyed(payload));
    this.combat.on('kill', ({ coins, boss }) => {
      if (this.#runnerMode !== 'course') return;
      this.run.addCoins(coins);
      if (boss) this.#resupplyMissiles(1);
    });

    /*
     * What the run has collected. Coins, fuel and power-ups are placed ahead of the aircraft
     * on the same recycled-grid principle as the fight, and their flashes borrow the fight's
     * impact pool rather than owning one — one draw call of feedback for the whole game.
     */
    this.run = new RunState();
    this.pickups = new Pickups({
      preset: this.quality.preset,
      flash: (position, options) => this.combat.impacts.spawn(position, options),
    });
    this.scene.add(this.pickups.group);

    this.factory = new AircraftFactory({
      anisotropy: this.quality.preset.anisotropy,
      paintTextureSize: this.quality.preset.paintTextureSize,
    });
    this.aircraft = await this.#loadAircraft(this.profile.equipped('aircraft'));
    this.scene.add(this.aircraft.object3D);

    this.cameraRig = new CameraController(this.camera);
    this.cameraRig.snap(this.aircraft);
    this.practiceCourse = new PracticeCourse();
    this.scene.add(this.practiceCourse.group);
    this.runnerCourse = new RunnerCourse(this.pickups);
    this.scene.add(this.runnerCourse.group);

    // One key press, one toggle: the InputManager reports the edge, not the held key.
    this.#unsubscribeInput = this.input?.on('pause', () => this.togglePause()) ?? null;
    this.#unsubscribeRunner = this.input?.on('runner', (...command) => this.runnerCommand(...command)) ?? null;

    this.#addEventListeners();
    this.state.set(STATES.MENU);

    // Start the loop immediately: the demonstration sortie is the menu's backdrop,
    // so the menu must never sit in front of an unrendered canvas.
    this.#run();
    return this;
  }

  #loadAircraft(id) {
    if (this.#aircraftById.has(id)) return Promise.resolve(this.#aircraftById.get(id));
    if (!this.#aircraftLoading.has(id)) {
      const pending = this.factory.create(id).then(({ aircraft, group, source, effects }) => {
        const player = new PlayerAircraft({ aircraft, model: group, source, effects });
        if (this.#disposed) {
          this.#disposeAirframe(player);
          this.factory.dispose();
          return null;
        }
        this.#aircraftById.set(id, player);
        return player;
      }).finally(() => this.#aircraftLoading.delete(id));
      this.#aircraftLoading.set(id, pending);
    }
    return this.#aircraftLoading.get(id);
  }

  #disposeAirframe(player) {
    const geometries = new Set();
    player.effects?.group.removeFromParent();
    player.object3D.traverse((object) => {
      if (object.geometry) geometries.add(object.geometry);
    });
    for (const geometry of geometries) geometry.dispose();
  }

  async previewAircraft(id, canvas) {
    const player = await this.#loadAircraft(id);
    if (!player || !canvas.isConnected || !this.state.is(STATES.HANGAR)) return;
    this.#preview ??= new AircraftPreview();
    this.#preview.draw(this.renderer, player, canvas, this.scene.environment);
  }

  #applyLoadout(player, runnerMode = null) {
    if (this.#flightController) {
      this.aircraft.controller = this.#flightController;
      this.#flightController = null;
    }
    if (this.aircraft !== player) {
      this.scene.remove(this.aircraft.object3D);
      this.aircraft = player;
      this.scene.add(player.object3D);
    }
    this.aircraft.reset();
    this.#runnerMode = runnerMode;
    if (runnerMode) {
      this.#flightController = this.aircraft.controller;
      this.aircraft.controller = new RunnerController({ progressive: runnerMode === 'course' });
      this.aircraft.sync(1);
      this.practiceCourse.update(0);
    }
    this.practiceCourse.group.visible = Boolean(runnerMode);
    this.runnerCourse.group.visible = runnerMode === 'course';
    this.cameraRig.runner = Boolean(runnerMode);
    this.#missiles = runnerMode ? RUNNER_MISSILE_CAPACITY : 0;
    this.#runnerMilestone = 0;
    this.#milestoneNotice = null;
    this.#missilePressed = false;
    this.#cannonPressed = false;
    this.weapon = WEAPONS.find(({ id }) => id === this.profile.equipped('weapon'));
    this.combat.reset({ armour: this.aircraft.aircraft.attributes.armour, weapon: this.weapon });
    this.cameraRig.snap(this.aircraft);
  }

  openMenuPanel(screen) {
    if (![STATES.HANGAR, STATES.SHOP, STATES.LEADERBOARD].includes(screen)) return false;
    if (!this.state.can(screen) && !this.state.is(screen)) return false;
    if (this.state.is(STATES.MENU, STATES.RESULTS)) this.#panelReturn = this.state.current;
    if (!this.state.is(screen)) this.#loadoutVisit += 1;
    this.profile.refresh();
    return this.state.set(screen);
  }

  closeMenuPanel() {
    if (!this.state.is(STATES.HANGAR, STATES.SHOP, STATES.LEADERBOARD)) return false;
    const destination = this.#panelReturn ?? STATES.MENU;
    this.#panelReturn = null;
    this.#loadoutVisit += 1;
    if (destination === STATES.MENU) {
      const player = this.#aircraftById.get(this.profile.equipped('aircraft'));
      if (player && player !== this.aircraft) this.#applyLoadout(player);
    }
    return this.state.set(destination);
  }

  async chooseLoadout(kind, id) {
    const visit = this.#loadoutVisit;
    const inShop = () => !this.#disposed && visit === this.#loadoutVisit && this.state.is(STATES.SHOP);
    const inHangar = () => !this.#disposed && visit === this.#loadoutVisit && this.state.is(STATES.HANGAR);
    if (kind === 'weapon' && inShop()) return this.profile.select(kind, id, inShop);
    if (kind !== 'aircraft' || !inHangar()) return false;
    const aircraft = AIRCRAFT.find((entry) => entry.id === id);
    if (!aircraft || (!this.profile.owns(kind, id) && this.profile.balance < aircraft.price)) {
      return false;
    }
    const player = await this.#loadAircraft(id);
    return player ? this.profile.select(kind, id, inHangar) : false;
  }

  get tier() {
    return this.quality?.tier ?? 'unknown';
  }

  /** Everything the HUD, the results screen and the tests need to read. */
  telemetry() {
    const course = this.#runnerMode === 'course';
    const controller = this.aircraft?.controller;
    const fight = this.combat?.telemetry();
    return {
      state: this.state.current,
      runnerPractice: this.#runnerMode === 'practice',
      runnerCourse: course,
      courseGate: course ? this.runnerCourse.nextGate(controller.distance) : null,
      courseThreat: course && this.state.is(STATES.FLYING, STATES.PAUSED)
        ? this.combat.courseThreat(this.aircraft.renderPosition) : null,
      coursePace: course ? runnerTier(controller.distance) : null,
      courseMilestone: course && this.#milestoneNotice?.until > controller.elapsed ? this.#milestoneNotice : null,
      runnerBestDistance: this.#runnerBest,
      missiles: this.#missiles,
      tier: this.tier,
      renderScale: this.quality?.renderScale ?? 1,
      frameMs: this.frameMs,
      frameCount: this.frameCount,
      modelSource: this.aircraft?.source ?? 'none',
      zone: this.zones?.zone.id ?? 'none',
      zoneName: this.zones?.zone.name ?? '',
      /** Scene budget: what the atmosphere and the land are actually costing. */
      clouds: this.clouds?.count ?? 0,
      islands: this.terrain?.placed ?? 0,
      islandCapacity: this.terrain?.capacity ?? 0,
      /** Whether the airframe has moving control surfaces to deflect. */
      controlSurfaces: Boolean(this.aircraft?.surfaces),
      /** Where the nose is pointing on screen, as a percentage of the frame. */
      reticle: this.#projectReticle(),
      coinGuide: this.#projectCoin(),
      contacts: this.#projectContacts(),
      /**
       * Coins, the power-up slots and the longest countdown, from `RunState`. The slots are
       * the same objects every frame, so the HUD can read them without anything being
       * allocated.
       */
      ...(this.run?.snapshot() ?? {}),
      /** What is in the sky, for the tests and the scene budget readout. */
      coinsInAir: this.pickups?.coinsActive ?? 0,
      fuelInAir: this.pickups?.fuelActive ?? 0,
      powerInAir: this.pickups?.powerActive ?? 0,
      pickupCapacity: this.pickups?.capacity ?? 0,
      ...fight,
      ...(this.aircraft?.telemetry() ?? {}),
      combatScore: fight?.score ?? 0,
      score: course ? runnerScore(controller.distance, this.run.coins, fight.score) : fight?.score ?? 0,
      /*
       * A finished run's numbers, spread last so they win over the live aircraft's odometer:
       * the wreck keeps flying while the summary is up, but the run does not keep scoring.
       */
      ...(this.#summary ?? {}),
      /** The local record, and whether the run that just ended beat it. */
      bestDistance: course ? this.#runnerBest : this.bestDistance,
      balance: this.profile.balance,
      banking: this.#banking,
      weapon: this.weapon?.id ?? WEAPONS[0].id,
      newBest: this.#summary?.newBest ?? false,
    };
  }

  /**
   * Project a point far down the aircraft's own nose into screen space.
   *
   * The reticle has to be where the gun is pointing, not in the middle of the frame: the
   * chase camera sits above and behind the aircraft, so the nose is not at the centre and
   * moves around the frame as the aircraft pitches and rolls.
   */
  #projectReticle() {
    if (!this.camera || !this.aircraft) return null;
    this.#reticlePoint
      .copy(this.aircraft.renderPosition)
      .addScaledVector(this.#runnerMode ? COURSE_FORWARD : this.aircraft.forward, 600)
      .project(this.camera);

    return {
      x: (this.#reticlePoint.x * 0.5 + 0.5) * 100,
      y: (-this.#reticlePoint.y * 0.5 + 0.5) * 100,
      // A point behind the camera projects to nonsense; the HUD hides it instead.
      onScreen: this.#reticlePoint.z <= 1,
    };
  }

  #projectCoin() {
    if (!this.state.is(STATES.FLYING, STATES.PAUSED) || !this.camera || !this.pickups) return null;
    const { renderPosition, forward } = this.aircraft;
    // The course itself shows the entire trail. A reticle over the next token obscures it.
    if (this.#runnerMode) return null;
    const coin = this.pickups.nextCoin(renderPosition, forward);
    if (!coin) return null;

    return this.#projectGuide(coin, renderPosition.distanceTo(coin));
  }

  #projectContacts() {
    if (!this.state.is(STATES.FLYING, STATES.PAUSED) || !this.combat) return null;
    const { renderPosition, forward } = this.aircraft;
    const course = this.#runnerMode === 'course';
    const direction = course ? COURSE_FORWARD : forward;
    const locked = course ? this.combat.aimCourseTarget(renderPosition) : this.combat.aimTarget(renderPosition, direction);
    let enemy = locked;
    let enemyPriority = Infinity;
    let balloon = null;
    let balloonDistance = 700;

    if (!enemy) {
      for (const contact of this.combat.enemies.active) {
        this.#contactOffset.subVectors(contact.position, renderPosition);
        const range = this.#contactOffset.length();
        if (range > (course ? 340 : 1350)) continue;
        const ahead = this.#contactOffset.dot(direction);
        if (course && ahead < 14) continue;
        const priority = range + (ahead < 0 ? 550 : 0);
        if (priority < enemyPriority) {
          enemy = contact;
          enemyPriority = priority;
        }
      }
    }

    for (const obstacle of this.combat.obstacles.active) {
      this.#contactOffset.subVectors(obstacle.position, renderPosition);
      const range = this.#contactOffset.length();
      if (range < balloonDistance && this.#contactOffset.dot(forward) > range * 0.62) {
        balloon = obstacle;
        balloonDistance = range;
      }
    }

    return {
      target: enemy ? {
        ...this.#projectGuide(enemy.position, renderPosition.distanceTo(enemy.position)),
        name: course && enemy.type.id !== 'drone' && enemy.type !== RUNNER_BOSS ? `${enemy.type.name} fighter` : enemy.type.name,
        locked: enemy === locked,
      } : null,
      balloon: balloon ? this.#projectGuide(balloon.position, balloonDistance) : null,
    };
  }

  #projectGuide(position, distance) {
    const point = this.#guidePoint.copy(position).applyMatrix4(this.camera.matrixWorldInverse);
    const behind = point.z >= -this.camera.near;
    if (behind) {
      // Keep the direction of a hostile behind the viewpoint without projecting it
      // through the camera, which would mirror its direction on the screen.
      const angle = Math.atan2(-point.y, point.x || 0.01);
      return {
        x: clamp(50 + Math.cos(angle) * 80, 8, 92),
        y: clamp(50 + Math.sin(angle) * 80, 25, 82),
        edge: true,
        angle: angle * 180 / Math.PI,
        distance,
      };
    }

    point.applyMatrix4(this.camera.projectionMatrix);
    const x = 50 + point.x * 50;
    const y = 50 - point.y * 50;
    const edgeX = clamp(x, 8, 92);
    const edgeY = clamp(y, 25, 82);
    return {
      x: edgeX,
      y: edgeY,
      edge: x !== edgeX || y !== edgeY,
      angle: Math.atan2(y - edgeY, x - edgeX) * 180 / Math.PI,
      distance,
    };
  }

  #guidePoint = new Vector3();
  #contactOffset = new Vector3();

  #reticlePoint = new Vector3();

  /** Begin a flight. Nothing a previous run collected survives into this one. */
  start({ runnerMode = null } = {}) {
    if (this.#banking) return false;
    if (!this.state.is(STATES.FLYING) && !this.state.can(STATES.FLYING)) return false;
    const id = this.profile.equipped('aircraft');
    const player = this.#aircraftById.get(id);
    if (!player) {
      if (this.#queuedStart) return false;
      const state = this.state.current;
      const visit = this.#loadoutVisit;
      this.#queuedStart = this.#loadAircraft(id).then((loaded) => {
        if (loaded && this.state.is(state) && visit === this.#loadoutVisit
            && this.profile.equipped('aircraft') === id) this.start({ runnerMode });
      }).catch((error) => console.error('[SkyCombat] could not load aircraft', error))
        .finally(() => { this.#queuedStart = null; });
      return false;
    }

    this.#summary = null;
    this.#manualZone = false;
    this.#nextZoneAt = ZONE_LEG_METRES;
    this.zones.setZone(DEFAULT_ZONE_ID, { seconds: 0 });
    this.#applyLoadout(player, runnerMode);
    this.run?.reset();
    this.pickups?.reset();
    if (runnerMode === 'course') {
      this.runnerCourse.reset();
      this.combat.prepareCourse();
    }
    this.accumulator = 0;
    if (!this.state.set(STATES.FLYING)) return false;
    this.emit('flightStarted');
    this.#run();
    return true;
  }

  /**
   * Move to another scenery zone over `seconds`.
   *
   * The architecture for later transitions: one call, and the sky, the water, the fog, the
   * light, the clouds and the land transition together. An explicit choice holds for this flight.
   *
   * @param {string} id
   * @param {{seconds?:number}} [options]
   */
  setZone(id, options) {
    const changed = this.zones?.setZone(id, options) ?? false;
    if (changed) this.#manualZone = true;
    return changed;
  }

  /**
   * Hold the flight. The scene keeps rendering, which is what makes a pause look
   * like a pause rather than a freeze — and means pause never needs a second loop.
   *
   * Only a live flight can be paused. Asking from the menu or the results screen answers
   * `false` without touching the state machine, so a stray key press cannot print a refused
   * transition or interrupt a summary the player is reading.
   *
   * @returns {boolean} whether the state actually changed
   */
  pause() {
    if (!this.state.is(STATES.FLYING)) return false;
    this.#missilePressed = false;
    this.#cannonPressed = false;
    if (!this.state.set(STATES.PAUSED)) return false;
    this.emit('paused');
    return true;
  }

  /** Release the hold. Safe to call when not paused. */
  resume() {
    if (this.state.is(STATES.PAUSED)) {
      this.state.set(STATES.FLYING);
      this.emit('resumed');
    }
    this.#run();
    return true;
  }

  /** What the pause key does: one press, one change, whichever way it goes. */
  togglePause() {
    if (this.state.is(STATES.FLYING)) return this.pause();
    if (this.state.is(STATES.PAUSED)) return this.resume();
    return false;
  }

  /** Return to the menu, keeping the aircraft flying as a backdrop. */
  toMenu() {
    if (!this.state.is(STATES.MENU) && !this.state.can(STATES.MENU)) return false;
    this.#summary = null;
    this.#panelReturn = null;
    this.#loadoutVisit += 1;
    this.#applyLoadout(this.#aircraftById.get(this.profile.equipped('aircraft')) ?? this.aircraft);
    this.run?.reset();
    this.pickups?.reset();
    this.state.set(STATES.MENU);
    this.#run();
    return true;
  }

  on(event, listener) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(listener);
    return () => this.listeners.get(event)?.delete(listener);
  }

  emit(event, payload) {
    for (const listener of this.listeners.get(event) ?? []) {
      try {
        listener(payload);
      } catch (error) {
        console.error(`[SkyCombat] listener for "${event}" failed`, error);
      }
    }
  }

  /** Start the animation loop. Safe to call more than once. */
  #run() {
    if (this.started) return;
    this.started = true;
    this.lastTime = performance.now();
    this.renderer.setAnimationLoop(this.#tick);
  }

  #aspect() {
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    return height > 0 ? width / height : 16 / 9;
  }

  #tick = (now) => {
    const dt = Math.min(0.25, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.frameMs = dt * 1000;
    this.frameCount += 1;

    this.#update(dt);
    this.renderer.render(this.scene, this.camera);
    this.quality.update(this.frameMs);
    this.emit('frame', this.telemetry());
  };

  /** One frame: fixed-step simulation first, then the presentation layer. */
  #update(dt) {
    const step = RENDER.fixedStep;
    this.accumulator = Math.min(this.accumulator + dt, step * RENDER.maxSubSteps);
    while (this.accumulator >= step) {
      this.#simulate(step);
      this.accumulator -= step;
    }

    /*
     * Interpolate the rendered transform between the last two simulation states.
     * Without this, a display refreshing faster than the 60 Hz simulation — or one
     * whose frame times straddle the step boundary — shows the aircraft frozen for
     * several frames and then jumping, which reads as a shiver or a ghosted jet.
     */
    this.aircraft.sync(this.accumulator / step);
    this.aircraft.updateEffects(dt);

    if (!this.state.is(STATES.PAUSED, STATES.HANGAR, STATES.SHOP, STATES.LEADERBOARD)) this.zones.update(dt);
    if (this.cameraOverride) this.cameraOverride(this.camera, this.aircraft);
    else this.cameraRig.update(dt, this.aircraft);
    const focus = this.aircraft.renderPosition;
    const courseOrigin = this.aircraft.controller.courseOrigin ?? 0;
    this.sky.update(this.camera);
    this.lighting.update(this.sky.sunDirection, focus);
    this.world.update(dt, focus, courseOrigin);
    this.clouds.update(dt, this.camera, focus, this.aircraft.forward, courseOrigin);
    this.terrain.update(focus, courseOrigin);
    this.ridge.update(this.camera);
    this.combat.updateVisuals(dt, this.camera);
    this.pickups.updateVisuals(dt, this.camera);
  }

  #simulate(step) {
    // A paused or failed game holds its last state; everything else keeps flying.
    if (this.state.is(STATES.PAUSED, STATES.HANGAR, STATES.SHOP, STATES.LEADERBOARD, STATES.ERROR)) return;

    // Flying is the player's aircraft, the fight and what the run has collected; the menu
    // backdrop flies itself.
    if (this.state.is(STATES.FLYING)) {
      this.#simulateFlight(step);
      return;
    }

    // A finished run: the wreck glides on with the controls centred, rather than keeping
    // whatever the player was holding when it came apart.
    if (this.state.is(STATES.RESULTS)) {
      if (this.#runnerMode) return;
      this.aircraft.update(step, COAST_INPUT);
      return;
    }

    this.aircraft.update(step, this.#demoInput(step));
  }

  /**
   * One fixed step of a live flight: fly, fight, collect, then let the clocks run.
   *
   * The order matters. The aircraft moves first, because everything else reacts to where it
   * is; the fight runs next, because a hull loss has to end the run before anything is
   * credited to it; collection comes after that, so a coin is only ever counted for an
   * aircraft that is still flying.
   */
  #simulateFlight(step) {
    const controller = this.aircraft.controller;

    if (this.#runnerMode) {
      this.aircraft.update(step, { fire: this.#cannonPressed || (this.input?.read().fire ?? false) });
      if (this.#runnerMode === 'course') this.#creditMilestones(controller);
      if (-controller.position.z >= COURSE_REBASE) {
        controller.rebaseCourse(COURSE_REBASE);
        this.cameraRig.shiftCourse(COURSE_REBASE);
        this.combat.shiftCourse(COURSE_REBASE);
        this.clouds.shiftCourse(COURSE_REBASE);
        this.pickups.shiftCourseCoins(COURSE_REBASE);
      }
      const launch = this.#missilePressed && this.#missiles > 0;
      if (this.combat.updateRunner(step, controller, launch, this.#runnerMode === 'course')) this.#missiles -= 1;
      this.#cannonPressed = false;
      this.#missilePressed = false;
      const dangerLanes = this.#runnerMode === 'course' ? this.combat.courseThreat(controller.position)?.lanes : 0;
      this.practiceCourse.update(controller.distance, controller.courseOrigin, dangerLanes);
      if (this.#runnerMode === 'course' && this.state.is(STATES.FLYING)) this.#simulateCourse(step, controller);
      return;
    }

    this.aircraft.update(step, this.input?.read());
    this.combat.update(step, controller);

    // The hull reaching zero ends the run from inside the fight, which changes the state
    // half-way through this step. Nothing is left to credit after that.
    if (!this.state.is(STATES.FLYING)) return;

    this.pickups.update(step, controller);
    this.#collectPickups(controller);
    this.run.update(step);
    this.#applyPowerups();

    // Fuel is the other way a run can end. `#endRun` refuses a second ending, so arriving
    // here in the same step as a hull loss costs nothing.
    if (isFuelEmpty(controller.fuel)) {
      this.#endRun('fuel');
      return;
    }

    if (!this.#manualZone && controller.distance >= this.#nextZoneAt) {
      this.#nextZoneAt = (Math.floor(controller.distance / ZONE_LEG_METRES) + 1) * ZONE_LEG_METRES;
      this.zones.setZone(zoneForDistance(controller.distance));
    }
  }

  #simulateCourse(step, controller) {
    this.runnerCourse.update(controller.distance, controller.courseOrigin);
    const hit = this.runnerCourse.takeHit(controller);
    if (hit) this.combat.hitCourseHazard(hit, controller.position);
    if (!this.state.is(STATES.FLYING)) return;

    const coins = this.pickups.updateCourseCoins(step, controller);
    if (coins > 0) {
      this.run.addCoins(coins);
      this.emit('coin');
    }
  }

  #creditMilestones(controller) {
    const reached = Math.floor(controller.distance / RUNNER_MILESTONE_METRES);
    while (this.#runnerMilestone < reached) {
      this.#runnerMilestone += 1;
      const { coins, missiles } = runnerMilestone(this.#runnerMilestone);
      this.run.addCoins(coins);
      const resupplied = this.#resupplyMissiles(missiles);
      this.#milestoneNotice = { number: this.#runnerMilestone, coins, missiles: resupplied, until: controller.elapsed + 2.4 };
      this.emit('coin');
    }
  }

  #resupplyMissiles(amount) {
    const added = Math.min(amount, RUNNER_MISSILE_CAPACITY - this.#missiles);
    this.#missiles += added;
    return added;
  }

  /** Credit whatever the aircraft has just flown through. */
  #collectPickups(controller) {
    const taken = this.pickups.collect(controller);

    if (taken.coins > 0) {
      this.run.addCoins(taken.coins);
      this.emit('coin');
    }

    if (taken.fuel > 0) {
      controller.fuel = addFuel(controller.fuel, taken.fuel);
      this.emit('refuelled', { fuel: controller.fuel });
    }

    // One orb, one effect: the orb was released before it was reported, so the same pickup
    // cannot start the same power-up twice.
    for (let i = 0; i < taken.power.length; i += 1) this.#startPowerup(taken.power[i]);
  }

  /** Start or refresh a power-up, and make its effect live immediately. */
  #startPowerup(id) {
    const result = this.run.activatePowerup(id);
    if (result === 'ignored') return;

    this.#applyPowerups();
    this.emit('powerup', { id, result, remaining: this.run.remaining(id) });
  }

  /**
   * Make the world match the power-up timers.
   *
   * State is the truth and the effects follow it, every step — nothing is switched on by one
   * event and off by another. A missed event cannot leave a boost running or the gun loaded,
   * and a timer that expires mid-frame is reflected in the same frame.
   */
  #applyPowerups() {
    const controller = this.aircraft.controller;
    controller.speedScale = this.run.isActive('boost') ? RUN.powerups.boostSpeedScale : 1;

    if (this.combat?.setSpecialAmmo(this.run.isActive('special'), RUN.powerups)) {
      this.emit('ammo', { special: this.combat.specialAmmo });
    }
  }

  /**
   * End the run, once, for any reason.
   *
   * The one door out of `FLYING`, so everything that must happen at the end happens here and in
   * this order: stop the fight, freeze the numbers, stop the effects, move the state, report.
   * A hull loss and an empty tank both arrive here, and the second call — whichever it is —
   * is refused by the first line.
   *
   * @param {string} reason `'fuel'`, or the source the fight reported (`'gunfire'`, ...)
   * @param {object|null} [detail] extra fields from the fight
   * @returns {boolean} whether this call ended it
   */
  #endRun(reason, detail = null) {
    if (!this.state.is(STATES.FLYING)) return false;
    // Stop the fight even when it did not cause this: fuel ends a run the hull never saw.
    this.combat?.finish();

    // Freeze the run before anything else can move — the same fixed step that would carry the
    // wreck onwards would also carry the odometer and the clocks.
    this.#summary = this.#freezeRun(reason);

    // The effects end with the run. The clocks are stopped and then applied through the same
    // state-to-effect path the flight uses, so no boost or loaded gun outlives the aircraft.
    this.run?.clearPowerups();
    this.#applyPowerups();

    this.state.set(STATES.RESULTS);
    this.emit('destroyed', { ...(detail ?? {}), ...this.telemetry() });
    return true;
  }

  /**
   * Take a copy of everything the run earned, and bank the record.
   *
   * The summary is the run's own account of itself, not a live reading: distance, time, coins,
   * kills, score and accuracy are all captured here, once. It is also the only place the local
   * record is written, so a run can be replayed without ever touching the store twice.
   *
   * @param {string} reason
   * @returns {object} frozen
   */
  #freezeRun(reason) {
    const controller = this.aircraft.controller;
    const fight = this.combat?.telemetry() ?? {};

    const distance = Math.max(0, controller.distance);
    const course = this.#runnerMode === 'course';
    const previousBest = course
      ? Math.max(this.#runnerBest, readBestDistance(this.storage, RUNNER_BEST_DISTANCE_KEY)) : this.bestDistance;
    const bestDistance = recordBestDistance(this.storage, distance, previousBest, course ? RUNNER_BEST_DISTANCE_KEY : undefined);
    const newBest = bestDistance > previousBest;
    if (course) this.#runnerBest = bestDistance;
    else this.bestDistance = bestDistance;
    const coins = this.run?.coins ?? 0;
    const kills = fight.kills ?? 0;
    const payout = course ? coins : flightReward({ distance, kills, coins });
    const banking = this.profile.bank(payout);
    if (banking) {
      this.#banking = true;
      banking.catch((error) => {
        console.error('[SkyCombat] could not bank flight reward', error);
      }).finally(() => {
        this.#banking = false;
        if (!this.#disposed) this.emit('wallet');
      });
    }

    return Object.freeze({
      reason,
      distance,
      elapsed: controller.elapsed,
      coins,
      kills,
      payout,
      score: course ? runnerScore(distance, coins, fight.score ?? 0) : fight.score ?? 0,
      shotsFired: fight.shotsFired ?? 0,
      shotsHit: fight.shotsHit ?? 0,
      accuracy: fight.accuracy ?? 0,
      hull: fight.hull ?? 0,
      fuel: controller.fuel,
      bestDistance,
      newBest,
    });
  }

  /**
   * The player's aircraft has been destroyed.
   *
   * Called once per run, and only from FLYING. `Combat` sets its own `ended` flag before it
   * emits, and the state machine refuses a second move to RESULTS, so a burst of collisions
   * arriving in the same frame cannot end the run twice or show two summaries.
   */
  #onDestroyed(payload) {
    return this.#endRun(payload?.source ?? 'hull', payload);
  }

  /**
   * Stage 2's scripted flight: a stable S-turn with a gentle altitude hold, so the
   * camera, the lighting and the reflections are all moving and can be judged.
   *
   * Roll is commanded as a *bank angle* and turned into a roll rate by a simple
   * proportional controller. Commanding a roll rate directly would roll the
   * aircraft continuously and end up inverted. Stage 3 replaces this with input.
   */
  #demoInput(step) {
    this.demoTime += step;
    const aircraft = this.aircraft.controller;
    const altitudeCorrection =
      (DEMO_FLIGHT.altitudeHold - aircraft.altitude) * DEMO_FLIGHT.altitudeGain;

    const targetBank = this.demo
      ? Math.sin((this.demoTime / DEMO_FLIGHT.bankPeriod) * Math.PI * 2) * DEMO_FLIGHT.bankAmplitude
      : 0;
    const roll = clamp((aircraft.bankAngle - targetBank) * DEMO_FLIGHT.bankGain, -1, 1);

    const pitch = this.demo
      ? Math.sin((this.demoTime / DEMO_FLIGHT.pitchPeriod) * Math.PI * 2) * DEMO_FLIGHT.pitchAmplitude +
        altitudeCorrection
      : altitudeCorrection;

    return {
      roll,
      pitch: clamp(pitch, -1, 1),
      throttle: DEMO_FLIGHT.throttle,
      boost: false,
    };
  }

  #addEventListeners() {
    this.#onResize = () => {
      this.quality.resize();
      this.camera.aspect = this.#aspect();
      this.camera.updateProjectionMatrix();
    };
    this.#onVisibility = () => {
      if (document.hidden) {
        this.renderer.setAnimationLoop(null);
      } else if (this.started) {
        this.lastTime = performance.now();
        this.renderer.setAnimationLoop(this.#tick);
      }
    };

    window.addEventListener('resize', this.#onResize);
    window.addEventListener('orientationchange', this.#onResize);
    document.addEventListener('visibilitychange', this.#onVisibility);
  }

  /** Stop everything and release GPU resources. */
  dispose() {
    this.#disposed = true;
    this.renderer.setAnimationLoop(null);
    this.started = false;
    this.#unsubscribeInput?.();
    this.#unsubscribeRunner?.();
    this.#unsubscribeInput = null;
    window.removeEventListener('resize', this.#onResize);
    window.removeEventListener('orientationchange', this.#onResize);
    document.removeEventListener('visibilitychange', this.#onVisibility);
    this.sky?.dispose();
    this.lighting?.dispose();
    this.world?.dispose();
    this.clouds?.dispose();
    this.terrain?.dispose();
    this.ridge?.dispose();
    this.combat?.dispose();
    this.practiceCourse?.dispose();
    this.runnerCourse?.dispose();
    this.pickups?.dispose();
    for (const player of this.#aircraftById.values()) this.#disposeAirframe(player);
    this.#aircraftById.clear();
    this.factory?.dispose();
    this.renderer?.dispose();
    this.listeners.clear();
  }
}
