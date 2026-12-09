import { Euler } from 'three';
import { AircraftController } from './AircraftController.js';
import { FLIGHT } from '../game/config.js';
import { clamp, damp } from '../game/math.js';
import { advanceDistance } from '../run/distance.js';
import { runnerSpeed, RUNNER_START_SPEED } from '../run/runnerProgress.js';

export const RUNNER = Object.freeze({ laneSpacing: 22, heightSpacing: 13, speed: RUNNER_START_SPEED });

/** Three lanes and three height bands on a straight course along -Z. */
export class RunnerController extends AircraftController {
  lane = 0;
  heightBand = 0;
  courseOrigin = 0;
  #bank = 0;
  #pitch = 0;
  #rotation = new Euler(0, 0, 0, 'YXZ');

  constructor({ progressive = false } = {}) {
    super();
    this.progressive = progressive;
    this.speed = RUNNER.speed;
  }

  get bankAngle() {
    return this.#bank;
  }

  reset(options) {
    super.reset(options);
    this.lane = 0;
    this.heightBand = 0;
    this.courseOrigin = 0;
    this.#bank = 0;
    this.#pitch = 0;
    this.speed = RUNNER.speed;
  }

  move(axis, direction) {
    if (axis === 'lane') this.lane = clamp(this.lane + direction, -1, 1);
    if (axis === 'height') this.heightBand = clamp(this.heightBand + direction, -1, 1);
  }

  rebaseCourse(distance) {
    this.courseOrigin += distance;
    this.position.z += distance;
    this.previousPosition.z += distance;
  }

  step(dt) {
    this.previousPosition.copy(this.position);
    this.previousQuaternion.copy(this.quaternion);

    const targetX = this.lane * RUNNER.laneSpacing;
    const targetY = FLIGHT.startAltitude + this.heightBand * RUNNER.heightSpacing;
    const lateral = clamp((targetX - this.position.x) / RUNNER.laneSpacing, -1, 1);
    const vertical = clamp((targetY - this.position.y) / RUNNER.heightSpacing, -1, 1);

    this.speed = this.progressive ? runnerSpeed(this.distance) : RUNNER.speed;
    this.distance = advanceDistance(this.distance, this.speed, dt);
    this.elapsed += dt;
    this.position.set(damp(this.position.x, targetX, 13, dt), damp(this.position.y, targetY, 11, dt), this.courseOrigin - this.distance);
    this.input.roll = lateral;
    this.input.pitch = vertical;
    this.#bank = damp(this.#bank, -lateral * 0.48, 24, dt);
    this.#pitch = damp(this.#pitch, vertical * 0.2, 22, dt);
    this.quaternion.setFromEuler(this.#rotation.set(this.#pitch, 0, this.#bank));
  }

  telemetry() {
    return { ...super.telemetry(), pitch: this.#pitch, lane: this.lane, heightBand: this.heightBand };
  }
}
