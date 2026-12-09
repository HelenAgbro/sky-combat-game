import { formatDistance } from '../run/distance.js';

export const START_NG = 'https://start.ng';
export const GAME_NAME = 'sky-combat';
export const GAME_URL = 'https://sky-combat.start.ng/';
const API = 'https://api.start.ng';
const MAX_STAT = 1_000_000_000;
const BOARD_LIMIT = 15;

function stat(value) {
  return Number.isFinite(value) ? Math.min(MAX_STAT, Math.max(0, Math.round(value))) : 0;
}

export function runStats({ distance, coins, kills }) {
  return { distance: stat(distance), coins: stat(coins), kills: stat(kills) };
}

export function shareUrl(distance, runner = false) {
  const url = new URL('https://x.com/intent/post');
  const game = runner ? 'the Sky Combat runner course' : 'Sky Combat';
  url.searchParams.set('text', `I flew ${formatDistance(stat(distance))} in ${game}. Can you beat my distance?`);
  url.searchParams.set('url', `${START_NG}/games/${GAME_NAME}`);
  return url.href;
}

function faceUrl(value) {
  if (typeof value !== 'string' || value.length > 500_000) return '';
  return /^data:image\/png;base64,[a-z0-9+/=]+$/i.test(value) ? value : '';
}

function playerFrom(value) {
  if (!value || typeof value.name !== 'string') return null;
  return {
    id: Number.isSafeInteger(value.id) && value.id > 0 ? value.id : null,
    name: value.name.trim().slice(0, 80) || 'Guest',
    account: typeof value.account === 'string' ? value.account.trim().slice(0, 64) : '',
    face: faceUrl(value.face),
  };
}

/** Manual start.ng connect bridge. No browser tokens or credentials are stored by the game. */
export class StartNg {
  #frame = null;
  #frameReady = null;
  #pending = new Map();
  #refreshing = null;
  #listeners = new Set();
  #disposed = false;
  #player = null;
  #sequence = 0;

  constructor({ win = window, doc = document, timeout = 5000 } = {}) {
    this.win = win;
    this.doc = doc;
    this.timeout = timeout;
    this.hosted = win.location.origin === new URL(GAME_URL).origin;
    this.signInUrl = this.hosted
      ? `${START_NG}/?return_to=${encodeURIComponent(win.location.origin + win.location.pathname)}`
      : GAME_URL;
  }

  get player() {
    return this.#player;
  }

  start(onChange) {
    this.#listeners.add(onChange);
    if (!this.hosted) return;
    this.#stripSessionFragment();
    this.win.addEventListener('message', this.#receive);
    this.win.addEventListener('focus', this.#onFocus);
    this.doc.addEventListener('visibilitychange', this.#onFocus);
    this.refreshPlayer();
  }

  #stripSessionFragment() {
    const { hash, pathname, search } = this.win.location;
    if (new URLSearchParams(hash.slice(1)).has('startng_session')) {
      this.win.history.replaceState(this.win.history.state, '', pathname + search);
    }
  }

  #onFocus = () => {
    if (!this.doc.hidden) this.refreshPlayer();
  };

  #connect() {
    if (this.#frameReady) return this.#frameReady;
    const frame = this.doc.createElement('iframe');
    frame.hidden = true;
    frame.title = 'start.ng connection';
    frame.src = `${START_NG}/connect`;
    this.#frame = frame;
    this.#frameReady = new Promise((resolve) => {
      const finish = (ready) => {
        this.win.clearTimeout(timer);
        this.#pendingFrame = null;
        frame.onload = null;
        frame.onerror = null;
        resolve(ready);
        if (!ready) {
          frame.remove();
          this.#frame = null;
          this.#frameReady = null;
        }
      };
      const timer = this.win.setTimeout(() => finish(false), this.timeout);
      frame.onload = () => finish(true);
      frame.onerror = () => finish(false);
      this.#pendingFrame = () => finish(false);
    });
    this.doc.body.append(frame);
    return this.#frameReady;
  }

  #pendingFrame = null;

  #receive = (event) => {
    if (event.origin !== START_NG || event.source !== this.#frame?.contentWindow) return;
    const reply = event.data;
    const request = this.#pending.get(reply?.requestId);
    if (request && reply.type === request.type) request.finish(reply);
  };

  async #ask(message, type) {
    if (!this.hosted || this.#disposed || !await this.#connect() || this.#disposed) return null;
    const requestId = `sky-${++this.#sequence}`;
    return new Promise((resolve) => {
      const finish = (value) => {
        this.win.clearTimeout(timer);
        this.#pending.delete(requestId);
        resolve(value);
      };
      const timer = this.win.setTimeout(() => finish(null), this.timeout);
      this.#pending.set(requestId, { type, finish });
      try {
        this.#frame.contentWindow.postMessage({ ...message, requestId }, START_NG);
      } catch {
        finish(null);
      }
    });
  }

  refreshPlayer() {
    if (this.#refreshing) return this.#refreshing;
    this.#refreshing = this.#ask({ type: 'startng:whoami' }, 'startng:user').then((reply) => {
      const user = playerFrom(reply?.user);
      this.#player = reply ? { user: user?.id ? user : null, guest: playerFrom(reply.guest) } : null;
      for (const listener of this.#listeners) listener(this.#player);
      return this.#player;
    }).finally(() => { this.#refreshing = null; });
    return this.#refreshing;
  }

  async saveRun(stats, pilotId) {
    if (!this.hosted || !pilotId) return { state: 'guest' };
    const player = await this.refreshPlayer();
    if (!player) return { state: 'unavailable' };
    if (player.user?.id !== pilotId) return { state: 'changed' };
    const reply = await this.#ask({ type: 'startng:score', stats: runStats(stats) }, 'startng:scoreSaved');
    if (!reply?.ok || !reply.result) return { state: 'unavailable' };
    return { state: 'saved', rank: reply.result.rank, improved: reply.result.improved === true };
  }

  async leaderboard() {
    if (this.hosted) {
      const reply = await this.#ask({ type: 'startng:leaderboard', limit: BOARD_LIMIT }, 'startng:leaderboardData');
      if (reply?.ok && Array.isArray(reply.entries)) return reply.entries.slice(0, BOARD_LIMIT);
    }
    if (this.#disposed) return null;
    try {
      const response = await this.win.fetch(`${API}/games/${GAME_NAME}/leaderboard?limit=${BOARD_LIMIT}`, {
        signal: AbortSignal.timeout(this.timeout),
      });
      if (!response.ok) return null;
      const entries = await response.json();
      return Array.isArray(entries) ? entries.slice(0, BOARD_LIMIT) : null;
    } catch {
      return null;
    }
  }

  dispose() {
    this.#disposed = true;
    this.win.removeEventListener('message', this.#receive);
    this.win.removeEventListener('focus', this.#onFocus);
    this.doc.removeEventListener('visibilitychange', this.#onFocus);
    for (const request of this.#pending.values()) request.finish(null);
    this.#listeners.clear();
    this.#pendingFrame?.();
    this.#frame?.remove();
  }
}
