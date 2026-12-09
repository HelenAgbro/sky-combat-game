/**
 * Sky Combat — main menu.
 *
 * The entry point: it starts a flight, reports the local distance record, which aircraft and
 * which asset pipeline are in use, and opens the hangar and weapon shop.
 */
import { formatDistance } from '../run/distance.js';

export class MainMenu {
  #root;
  #element;
  #aircraftLine;
  #best;

  constructor(root, { onStart, onPanel, onPerf, onSound } = {}) {
    this.#root = root;

    this.#element = document.createElement('div');
    this.#element.className = 'screen menu';
    this.#element.innerHTML = `
      <div class="menu-pilot" data-role="pilot"></div>
      <div class="menu-inner" data-enter>
        <div class="menu-copy">
          <a class="eyebrow menu-home" href="https://start.ng">← start.ng</a>
          <h1 class="wordmark">SKY <span>COMBAT</span></h1>
          <p class="tagline">Collect coins, dodge balloons and shoot down red-marked fighters.</p>
          <div class="menu-actions">
            <button class="btn primary" type="button" data-action="start">Start flight</button>
            <button class="btn ghost" type="button" data-action="hangar">Hangar</button>
            <button class="btn ghost" type="button" data-action="shop">Weapon shop</button>
          </div>
          <p class="menu-best" data-role="best">No flight recorded yet</p>
          <div class="menu-utilities">
            <button class="menu-perf" type="button" data-action="leaderboard">Leaderboard</button>
            <button class="menu-perf" type="button" data-action="sound" aria-pressed="true">Sound on</button>
            <button class="menu-perf" type="button" data-action="perf">Performance</button>
          </div>
        </div>
        <p class="aircraft-line muted"></p>
      </div>
    `;

    this.#aircraftLine = this.#element.querySelector('.aircraft-line');
    this.#best = this.#element.querySelector('[data-role="best"]');

    this.#element.querySelector('[data-action="start"]').addEventListener('click', () => onStart?.());
    for (const action of ['hangar', 'shop', 'leaderboard']) {
      const button = this.#element.querySelector(`[data-action="${action}"]`);
      button.addEventListener('click', () => onPanel?.(action, button));
    }

    this.#element.querySelector('[data-action="perf"]').addEventListener('click', () => onPerf?.());
    this.#element.querySelector('[data-action="sound"]').addEventListener('click', () => onSound?.());
    this.#root.append(this.#element);
  }

  /**
   * The distance record this browser has flown.
   *
   * Shown before the flight, because that is when it is worth something: it is the number the
   * player is about to try to beat. `0` means nothing has been recorded yet, which is said
   * plainly rather than as `0 m`.
   *
   * @param {number} metres
   */
  setBest(metres) {
    const value = Number.isFinite(metres) ? metres : 0;
    this.#best.textContent =
      value > 0 ? `Best flight: ${formatDistance(value)}` : 'No flight recorded yet';
    this.#best.classList.toggle('is-record', value > 0);
  }

  /** Which aircraft is on screen, and whether it came from code or a packed model. */
  setAircraft(name, source) {
    const origin =
      source === 'packed'
        ? 'licensed model, packed for start.ng'
        : 'TEMPORARY airframe built in code — no licensed model available yet';
    this.#aircraftLine.textContent = `${name} · ${origin}`;
    this.#aircraftLine.classList.toggle('is-temporary', source !== 'packed');
  }

  get element() {
    return this.#element;
  }

  show() {
    this.#element.classList.remove('is-hidden');
  }

  hide() {
    this.#element.classList.add('is-hidden');
  }

  dispose() {
    this.#element.remove();
  }
}
