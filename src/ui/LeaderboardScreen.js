import { formatDistance } from '../run/distance.js';

const whole = (value) => Number.isSafeInteger(value) && value >= 0;
const metric = (value) => whole(value) ? value.toLocaleString() : '—';

export class LeaderboardScreen {
  #element;
  #back;
  #status;
  #table;
  #rows;
  #retry;
  #platform;
  #entries = null;
  #pilotId = null;
  #request = 0;

  constructor(root, platform, { onBack, onPlay }) {
    this.#platform = platform;
    this.#element = document.createElement('section');
    this.#element.className = 'screen leaderboard is-hidden';
    this.#element.setAttribute('aria-labelledby', 'leaderboard-title');
    this.#element.innerHTML = `
      <div class="leaderboard-inner">
        <header class="leaderboard-top">
          <button class="btn ghost" type="button" data-action="back">← Back</button>
          <div class="leaderboard-pilot"></div>
        </header>
        <h2 id="leaderboard-title">Free-flight leaderboard</h2>
        <p class="leaderboard-note">Ranked by distance. Coins and shootdowns break ties.</p>
        <button class="btn ghost leaderboard-play" type="button" data-action="start">Play classic free flight</button>
        <p class="leaderboard-status" role="status"></p>
        <table aria-label="Sky Combat rankings" hidden>
          <thead><tr>
            <th scope="col">Rank</th><th scope="col">Pilot</th><th scope="col">Distance</th>
            <th scope="col">Coins</th><th scope="col">Kills</th>
          </tr></thead>
          <tbody></tbody>
        </table>
        <button class="btn ghost" type="button" data-action="retry-board" hidden>Try again</button>
      </div>
    `;
    this.#back = this.#element.querySelector('[data-action="back"]');
    this.#status = this.#element.querySelector('.leaderboard-status');
    this.#table = this.#element.querySelector('table');
    this.#rows = this.#element.querySelector('tbody');
    this.#retry = this.#element.querySelector('[data-action="retry-board"]');
    this.#back.addEventListener('click', onBack);
    this.#element.querySelector('[data-action="start"]').addEventListener('click', onPlay);
    this.#retry.addEventListener('click', () => this.#load());
    this.#element.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') onBack();
    });
    root.append(this.#element);
  }

  get pilotSlot() {
    return this.#element.querySelector('.leaderboard-pilot');
  }

  setPlayer(player) {
    this.#pilotId = player?.user?.id ?? null;
    if (this.#entries) this.#renderRows();
  }

  show(origin) {
    if (!this.#element.classList.contains('is-hidden')) return;
    this.#back.textContent = origin === 'results' ? '← Flight results' : '← Main menu';
    this.#element.classList.remove('is-hidden');
    this.#element.scrollTop = 0;
    this.#back.focus({ preventScroll: true });
    this.#load();
  }

  async #load() {
    const request = ++this.#request;
    this.#entries = null;
    this.#table.hidden = true;
    this.#retry.hidden = true;
    this.#status.textContent = 'Loading flights…';
    const entries = await this.#platform.leaderboard();
    if (request !== this.#request) return;
    if (!entries) {
      this.#status.textContent = 'The leaderboard is unavailable right now.';
      this.#retry.hidden = false;
      return;
    }
    this.#entries = entries.filter((entry) => whole(entry?.rank) && entry.rank > 0
      && typeof entry.name === 'string');
    if (this.#entries.length === 0) {
      this.#status.textContent = 'No ranked flights yet.';
      return;
    }
    this.#status.textContent = '';
    this.#table.hidden = false;
    this.#renderRows();
  }

  #renderRows() {
    const rows = this.#entries.map((entry) => {
      const row = document.createElement('tr');
      const mine = entry.player_id === this.#pilotId && this.#pilotId !== null;
      row.classList.toggle('is-pilot', mine);
      const stats = entry.stats ?? {};
      const distance = whole(stats.distance) ? stats.distance : entry.score;
      for (const [index, text] of [
        metric(entry.rank),
        mine ? `${entry.name} (you)` : entry.name,
        whole(distance) ? formatDistance(distance) : '—',
        metric(stats.coins),
        metric(stats.kills),
      ].entries()) {
        const cell = document.createElement(index === 1 ? 'th' : 'td');
        if (index === 1) cell.scope = 'row';
        cell.textContent = text;
        row.append(cell);
      }
      return row;
    });
    this.#rows.replaceChildren(...rows);
  }

  hide() {
    this.#request += 1;
    this.#element.classList.add('is-hidden');
  }

  dispose() {
    this.hide();
    this.#element.remove();
  }
}
