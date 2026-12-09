import { AIRCRAFT } from '../data/aircraft.js';
import { WEAPONS } from '../data/weapons.js';
import { resolveStorage } from '../run/progress.js';

export const PROFILE_KEY = 'sky-combat.pilot.v1';
export const FLIGHT_REWARD = { perKilometre: 60, perKill: 75 };

const CATALOGS = { aircraft: AIRCRAFT, weapon: WEAPONS };
const count = (value) => Number.isFinite(value)
  ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(value)))
  : 0;

export function flightReward({ distance, kills, coins }) {
  const distanceCoins = count((distance / 1000) * FLIGHT_REWARD.perKilometre);
  const killCoins = count(kills) * FLIGHT_REWARD.perKill;
  return count(count(coins) + distanceCoins + killCoins);
}

function readProfile(storage, fallback) {
  let saved;
  try {
    saved = JSON.parse(storage?.getItem(PROFILE_KEY));
  } catch {
    if (fallback) return fallback;
  }

  const profile = { balance: count(saved?.balance) };
  for (const [kind, catalog] of Object.entries(CATALOGS)) {
    const owned = saved?.[kind]?.owned;
    const ids = catalog.filter(({ id, price }) =>
      price === 0 || (Array.isArray(owned) && owned.includes(id))).map(({ id }) => id);
    const equipped = saved?.[kind]?.equipped;
    profile[kind] = { owned: ids, equipped: ids.includes(equipped) ? equipped : ids[0] };
  }
  return profile;
}

export class PilotProfile {
  #storage;
  #profile;
  #locks;

  constructor(storage = resolveStorage(), locks = globalThis.window?.navigator?.locks) {
    this.#storage = storage;
    this.#locks = locks;
    this.#profile = readProfile(storage);
  }

  get saved() {
    return Boolean(this.#storage);
  }

  get balance() {
    return this.#profile.balance;
  }

  equipped(kind) {
    return this.#profile[kind].equipped;
  }

  owns(kind, id) {
    return this.#profile[kind].owned.includes(id);
  }

  /** Pull in a change from another tab, while preserving a session-only profile. */
  refresh() {
    if (this.#storage) this.#profile = readProfile(this.#storage, this.#profile);
  }

  bank(reward) {
    const coins = count(reward);
    if (coins === 0) return;
    return this.#transact(() => {
      this.#profile.balance = count(this.balance + coins);
      this.#save();
    });
  }

  /** An unlock and its debit are saved together. Equipping owned gear is free. */
  select(kind, id, canApply = () => true) {
    if (!Object.prototype.hasOwnProperty.call(CATALOGS, kind)) return false;
    const item = CATALOGS[kind].find((entry) => entry.id === id);
    if (!item) return false;
    return this.#transact(() => {
      if (!canApply()) return false;
      const slot = this.#profile[kind];
      if (!slot.owned.includes(id)) {
        if (this.balance < item.price) return false;
        this.#profile.balance -= item.price;
        slot.owned.push(id);
      }
      if (slot.equipped !== id) {
        slot.equipped = id;
        this.#save();
      }
      return true;
    });
  }

  #transact(change) {
    const apply = () => {
      this.refresh();
      return change();
    };
    // A single localStorage write keeps the record together. A lock also serializes
    // the preceding read across tabs where Web Locks is available.
    if (this.#storage && this.#locks) {
      let entered = false;
      return this.#locks.request(PROFILE_KEY, () => {
        entered = true;
        return apply();
      }).catch((error) => {
        if (entered) throw error;
        // Some embedded contexts expose Web Locks but decline requests.
        return apply();
      });
    }
    return apply();
  }

  #save() {
    try {
      this.#storage?.setItem(PROFILE_KEY, JSON.stringify(this.#profile));
    } catch {
      this.#storage = null;
    }
  }
}
