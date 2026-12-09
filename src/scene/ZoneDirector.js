/**
 * Sky Combat — the zone director.
 *
 * Owns which scenery zone is active, and how a change from one to another happens. The
 * scene modules each already know how to re-dress themselves for a zone; this is the one
 * place that decides when, and hands them a *blended* zone while a transition is running,
 * so the sky, the water, the fog, the light, the clouds and the land all move together
 * instead of snapping one at a time.
 *
 * Two things are handled specially:
 *
 * - **The environment map** is rebuilt a handful of times across a transition rather than
 *   every frame. A PMREM render per frame would cost more than the whole scene, and the
 *   eye reads the colour change rather than the reflection.
 * - **Geometry** cannot be interpolated, so the scenery kinds flip at the midpoint, where
 *   the two descriptions are least alike. The terrain and the horizon band notice the new
 *   kind and rebuild themselves.
 *
 */
import { DEFAULT_ZONE_ID, getZone, ZONES } from '../data/zones.js';
import { blendZones } from './zoneBlend.js';

/** How many times the environment map is rebuilt during one transition. */
const ENV_REBUILDS = 6;

export class ZoneDirector {
  #sky;
  #world;
  #lighting;
  #clouds;
  #terrain;
  #ridge;
  #renderer;
  #scene;
  #active;
  #from = null;
  #to = null;
  #duration = 0;
  #elapsed = 0;
  #nextRebuild = 0;
  #swaps = 0;

  /**
   * @param {object} parts the scene modules a zone dresses, plus the renderer and scene
   *   for the exposure and the fog
   * @param {object} [options] `preset` is the quality tier, so the horizon band can pick a
   *   texture size before it is built
   */
  constructor({ sky, world, lighting, clouds, terrain, ridge, renderer, scene, zone = null }, { preset = {} } = {}) {
    this.#sky = sky;
    this.#world = world;
    this.#lighting = lighting;
    this.#clouds = clouds;
    this.#terrain = terrain;
    this.#ridge = ridge;
    this.#renderer = renderer;
    this.#scene = scene;
    this.#ridgePreset = preset;

    this.#active = zone ?? getZone(DEFAULT_ZONE_ID);
    this.apply(this.#active, { rebuild: false });
  }

  /** The zone on show. During a transition this is the blended description. */
  get zone() {
    return this.#active;
  }

  get transitioning() {
    return this.#to !== null;
  }

  /** 0 at the start of a transition, 1 at the end. */
  get progress() {
    return this.#to === null ? 1 : this.#elapsed / this.#duration;
  }

  /** How many times the scenery kinds have flipped. Read by the tests. */
  get swaps() {
    return this.#swaps;
  }

  /**
   * Begin a transition. Passing the active zone, or an unknown id, is a no-op.
   *
   * @param {string|object} zoneOrId
   * @param {{seconds?:number}} [options]
   * @returns {boolean} whether a transition started
   */
  setZone(zoneOrId, { seconds = 7 } = {}) {
    const zone = typeof zoneOrId === 'string' ? ZONES.find(({ id }) => id === zoneOrId) : zoneOrId;
    if (!zone) return false;
    if (zone.id === (this.#to?.id ?? this.#active.id) && !(seconds === 0 && this.#to)) return false;
    if (seconds === 0) {
      this.#setActive(zone, true);
      this.#to = null;
      this.#from = null;
      return true;
    }

    // Interrupting a transition blends from what is on screen right now, not from the
    // zone that transition started at — otherwise the colours would jump.
    this.#from = this.#active;
    this.#to = zone;
    this.#duration = Number.isFinite(seconds) ? Math.max(0.001, seconds) : 7;
    this.#elapsed = 0;
    this.#nextRebuild = this.#duration / ENV_REBUILDS;
    return true;
  }

  /**
   * Advance a transition, if one is running.
   *
   * @param {number} dt seconds
   * @returns {boolean} whether anything changed this frame
   */
  update(dt) {
    if (!this.#to) return false;

    this.#elapsed = Math.min(this.#elapsed + dt, this.#duration);
    const t = this.#elapsed / this.#duration;

    if (t >= 1) {
      this.#setActive(this.#to, true);
      this.#from = null;
      this.#to = null;
      return true;
    }

    const rebuild = this.#elapsed >= this.#nextRebuild;
    if (rebuild) this.#nextRebuild = (Math.floor(t * ENV_REBUILDS) + 1) * this.#duration / ENV_REBUILDS;
    this.#setActive(blendZones(this.#from, this.#to, t), rebuild);
    return true;
  }

  #setActive(zone, rebuild) {
    if (zone.scenery?.terrain !== this.#active.scenery?.terrain
        || zone.ridge?.kind !== this.#active.ridge?.kind) this.#swaps += 1;
    this.#active = zone;
    this.apply(zone, { rebuild });
  }

  /**
   * Push a zone description into every scene module.
   *
   * @param {object} zone
   * @param {{rebuild?: boolean}} [options]
   */
  apply(zone, { rebuild = true } = {}) {
    this.#sky.setZone(zone, { rebuild });
    this.#scene.environment = this.#sky.envMap;
    this.#world.setZone(zone);
    this.#lighting.setZone(zone);
    this.#clouds.setZone(zone);
    this.#terrain.setZone(zone);
    this.#ridge.setZone(zone, this.#ridgePreset);

    this.#renderer.toneMappingExposure = zone.exposure;
    this.#scene.background.set(zone.sky.horizon);
    if (this.#scene.fog) {
      this.#scene.fog.color.set(zone.fog.color);
      this.#scene.fog.near = zone.fog.near;
      this.#scene.fog.far = zone.fog.far;
    }
  }

  /** The quality tier, so the horizon band can pick a texture size. */
  setPreset(preset) {
    this.#ridgePreset = preset;
  }

  #ridgePreset = {};
}
