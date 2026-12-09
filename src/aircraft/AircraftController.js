/**
 * Sky Combat — the arcade flight model.
 *
 * Deliberately not a flight simulator: the aircraft has a throttle, a pitch, a
 * bank and a rudder. Steering changes the flight path while the jet banks,
 * and a centred stick returns it to level flight. Everything here is pure maths over a position and a quaternion, with
 * no renderer, no DOM and no allocation inside the loop, so it can be simulated
 * headlessly in the unit tests.
 */
import { Euler, Quaternion, Vector3 } from 'three';
import { BOUNDS, FLIGHT } from '../game/config.js';
import { clamp, damp, headingError, lerp, radialDistance } from '../game/math.js';
import { advanceDistance } from '../run/distance.js';
import { burnFuel } from '../run/fuel.js';

export const NEUTRAL_INPUT = Object.freeze({
  pitch: 0,
  roll: 0,
  yaw: 0,
  throttle: 0.6,
  boost: false,
});

const LOCAL_FORWARD = new Vector3(0, 0, -1);
const LOCAL_RIGHT = new Vector3(1, 0, 0);
const LOCAL_UP = new Vector3(0, 1, 0);

// Scratch objects, reused every step so the loop never allocates.
const _euler = new Euler();
const _forward = new Vector3();
const _right = new Vector3();
const _up = new Vector3();

const clamp01 = (value) => clamp(value, 0, 1);

/** Turn 0–10 hangar ratings into multipliers. */
export function scaleFromAttributes({ speed = 5, agility = 5, fuel = 5 } = {}) {
  return {
    speed: 0.86 + (speed / 10) * 0.34,
    agility: 0.8 + (agility / 10) * 0.5,
    fuel: 0.85 + (fuel / 10) * 0.5,
  };
}

export class AircraftController {
  #heading = 0;
  #pitch = 0;
  #bank = 0;
  #turnRate = 0;

  constructor({ attributes = {}, position = null } = {}) {
    this.position = position ? position.clone() : new Vector3(0, FLIGHT.startAltitude, 0);
    this.quaternion = new Quaternion();
    /**
     * The state at the end of the previous step. The renderer interpolates between
     * these two states, so the aircraft moves smoothly on a display that refreshes
     * faster — or more irregularly — than the fixed 60 Hz simulation.
     */
    this.previousPosition = this.position.clone();
    this.previousQuaternion = new Quaternion();
    this.speed = FLIGHT.cruiseSpeed;
    this.throttle = 0.6;
    this.fuel = 1;
    /**
     * A multiplier on the aircraft's speed ceiling, set by the speed-boost power-up and put
     * back to 1 when it expires or a run starts. It lives here rather than in the run state
     * because it is a property of the airframe's performance, not of the collection.
     */
    this.speedScale = 1;
    this.elapsed = 0;
    this.distance = 0;
    this.input = { ...NEUTRAL_INPUT };
    this.attributeScale = scaleFromAttributes(attributes);
    /** Which flight-area limit, if any, the aircraft is currently against. */
    this.boundary = 'clear';
    this.boundaryUrgency = 0;
  }

  /** Where the nose points. */
  get forward() {
    return _forward.copy(LOCAL_FORWARD).applyQuaternion(this.quaternion).clone();
  }

  get right() {
    return _right.copy(LOCAL_RIGHT).applyQuaternion(this.quaternion).clone();
  }

  get up() {
    return _up.copy(LOCAL_UP).applyQuaternion(this.quaternion).clone();
  }

  get altitude() {
    return this.position.y;
  }

  /** Roll relative to the horizon. Negative means that the right wing is down. */
  get bankAngle() {
    return this.#bank;
  }

  /** Update only the fields present in `partial`, so systems can share one input. */
  setInput(partial) {
    Object.assign(this.input, partial);
  }

  reset({ position = null, altitude = FLIGHT.startAltitude } = {}) {
    this.position.set(0, altitude, 0);
    if (position) this.position.copy(position);
    this.quaternion.identity();
    this.#heading = 0;
    this.#pitch = 0;
    this.#bank = 0;
    this.#turnRate = 0;
    // Keep the interpolation history consistent, or the first rendered frame jumps.
    this.previousPosition.copy(this.position);
    this.previousQuaternion.copy(this.quaternion);
    this.speed = FLIGHT.cruiseSpeed;
    this.throttle = 0.6;
    this.fuel = 1;
    // Nothing a power-up did to the airframe survives into the next run.
    this.speedScale = 1;
    this.elapsed = 0;
    this.distance = 0;
    this.input = { ...NEUTRAL_INPUT };
    this.boundary = 'clear';
    this.boundaryUrgency = 0;
  }

  /** Advance the aircraft by one fixed step. */
  step(dt) {
    // Remember where this step started, so the renderer can interpolate across it.
    this.previousPosition.copy(this.position);
    this.previousQuaternion.copy(this.quaternion);

    const { input } = this;
    const scale = this.attributeScale;
    // Throttle eases toward the requested setting.
    const requested = clamp(input.throttle ?? this.throttle, 0, 1);
    this.throttle += (requested - this.throttle) * Math.min(1, FLIGHT.throttleRate * 2 * dt);

    const ceiling =
      FLIGHT.maxSpeed * scale.speed * (input.boost ? FLIGHT.boostMultiplier : 1) * this.speedScale;
    const targetSpeed = FLIGHT.minSpeed + (ceiling - FLIGHT.minSpeed) * this.throttle;
    this.speed += (targetSpeed - this.speed) * Math.min(1, FLIGHT.speedResponse * dt);

    this.#steer(dt, input, scale.agility);
    _forward.copy(LOCAL_FORWARD).applyQuaternion(this.quaternion);
    this.position.addScaledVector(_forward, this.speed * dt);
    this.position.y = clamp(this.position.y, BOUNDS.minAltitude, BOUNDS.maxAltitude);

    const radius = radialDistance(this.position.x, this.position.z);
    if (radius > BOUNDS.hardRadius) {
      const pull = BOUNDS.hardRadius / radius;
      this.position.x *= pull;
      this.position.z *= pull;
    }

    // Fuel: opened throttle burns more, boost burns far more, and a thirsty airframe empties
    // sooner. The rule itself lives in `run/fuel.js`, which is unit tested.
    this.fuel = burnFuel(this.fuel, dt, input, FLIGHT, scale.fuel);

    // The odometer. One rule, shared with the tests and the results screen; it advances on the
    // fixed simulation step, so a second of flight covers the same ground at 30 fps as at 240.
    this.distance = advanceDistance(this.distance, this.speed, dt);
    this.elapsed += dt;
  }

  #steer(dt, input, agility) {
    const leftRight = clamp(input.roll ?? 0, -1, 1);
    const upDown = clamp(input.pitch ?? 0, -1, 1);
    const rudder = clamp(input.yaw ?? 0, -1, 1);

    const low = clamp01((BOUNDS.minAltitude + BOUNDS.altitudeBand - this.altitude) / BOUNDS.altitudeBand);
    const high = clamp01((this.altitude - BOUNDS.maxAltitude + BOUNDS.altitudeBand) / BOUNDS.altitudeBand);
    const altitudeUrgency = Math.max(low, high);
    const pitchTarget = lerp(upDown * FLIGHT.pitchLimit, (low - high) >= 0
      ? FLIGHT.recoveryPitch : -FLIGHT.recoveryPitch, altitudeUrgency);

    // Start turning with the input. Banking tracks the input too, so the turn does
    // not have to wait for the wings to roll, and a reversal never has to unwind a spin.
    const turnTarget = (leftRight * FLIGHT.turnRate + rudder * FLIGHT.yawRate) * agility;
    this.#turnRate = damp(this.#turnRate, turnTarget, FLIGHT.turnResponse * agility, dt);
    this.#bank = damp(this.#bank, -leftRight * FLIGHT.maxBank, FLIGHT.bankResponse * agility, dt);
    this.#pitch = damp(this.#pitch, pitchTarget, FLIGHT.pitchResponse * agility, dt);

    const radius = radialDistance(this.position.x, this.position.z);
    const edgeUrgency = clamp01((radius - BOUNDS.softRadius) / (BOUNDS.hardRadius - BOUNDS.softRadius));
    let turn = this.#turnRate;
    if (edgeUrgency > 0) {
      const error = headingError(
        Math.sin(this.#heading), -Math.cos(this.#heading), -this.position.x / radius, -this.position.z / radius,
      );
      turn = lerp(turn, -clamp(error, -1, 1) * BOUNDS.correctionRate, edgeUrgency);
    }

    this.#heading += turn * dt;
    // Pitch is relative to the horizon, including during hard banks.
    this.quaternion.setFromEuler(_euler.set(this.#pitch, -this.#heading, this.#bank, 'YXZ'));
    this.boundary = edgeUrgency > 0 ? 'edge' : altitudeUrgency > 0 ? 'altitude' : 'clear';
    this.boundaryUrgency = Math.max(edgeUrgency, altitudeUrgency);
  }

  /** A snapshot for the HUD, the results screen and the tests. */
  telemetry() {
    return {
      speed: this.speed,
      throttle: this.throttle,
      fuel: this.fuel,
      distance: this.distance,
      altitude: this.altitude,
      bank: this.bankAngle,
      pitch: this.#pitch,
      radius: radialDistance(this.position.x, this.position.z),
      elapsed: this.elapsed,
      boundary: this.boundary,
      boundaryUrgency: this.boundaryUrgency,
    };
  }
}
