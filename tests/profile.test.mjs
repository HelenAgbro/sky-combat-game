import assert from 'node:assert/strict';
import test from 'node:test';
import { flightReward, PilotProfile, PROFILE_KEY } from '../src/progression/PilotProfile.js';

function memoryStore() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}

test('a flight pays collected coins, whole distance rewards and destroyed enemies', () => {
  assert.equal(flightReward({ distance: 1534, kills: 2, coins: 7 }), 249);
  assert.equal(flightReward({ distance: NaN, kills: -1, coins: Infinity }), 0);
});

test('purchase and equip survive reload without charging again', () => {
  const store = memoryStore();
  const pilot = new PilotProfile(store);
  assert.equal(pilot.equipped('aircraft'), 'falcon');
  assert.equal(pilot.equipped('weapon'), 'standard');
  assert.equal(pilot.select('aircraft', 'viper'), false);
  pilot.bank(5400);
  assert.equal(pilot.select('aircraft', 'viper'), true);
  assert.equal(pilot.select('weapon', 'rapid'), true);

  const reloaded = new PilotProfile(store);
  assert.equal(reloaded.balance, 0);
  assert.equal(reloaded.equipped('aircraft'), 'viper');
  assert.equal(reloaded.equipped('weapon'), 'rapid');
  assert.equal(reloaded.select('aircraft', 'falcon'), true);
  assert.equal(reloaded.select('aircraft', 'viper'), true);
  assert.equal(reloaded.balance, 0);
});

test('profile changes from an earlier tab are taken into account when spending', () => {
  const store = memoryStore();
  const first = new PilotProfile(store);
  const second = new PilotProfile(store);
  first.bank(4200);
  assert.equal(second.select('aircraft', 'viper'), true);
  assert.equal(first.select('weapon', 'rapid'), false);
  assert.equal(first.balance, 0);
});

test('invalid records, unknown ids and a refused write leave a usable profile', () => {
  const store = memoryStore();
  store.setItem(PROFILE_KEY, '{"balance":-10,"aircraft":{"owned":["bogus"],"equipped":"viper"}}');
  const pilot = new PilotProfile(store);
  assert.equal(pilot.equipped('aircraft'), 'falcon');
  assert.equal(pilot.owns('aircraft', 'bogus'), false);
  assert.equal(pilot.select('weapon', 'toString'), false);
  assert.equal(pilot.balance, 0);

  store.setItem = () => { throw new Error('Storage denied'); };
  pilot.bank(1200);
  assert.equal(pilot.saved, false);
  assert.equal(pilot.select('weapon', 'rapid'), true);
  assert.equal(pilot.equipped('weapon'), 'rapid');
});

test('concurrent purchases serialize with a shared browser lock', async () => {
  const store = memoryStore();
  let queue = Promise.resolve();
  const locks = {
    request(key, callback) {
      assert.equal(key, PROFILE_KEY);
      queue = queue.then(callback);
      return queue;
    },
  };
  const first = new PilotProfile(store, locks);
  const second = new PilotProfile(store, locks);
  const results = await Promise.all([
    first.bank(4200),
    first.select('aircraft', 'viper'),
    second.select('weapon', 'rapid'),
  ]);
  assert.deepEqual(results, [undefined, true, false]);
  assert.equal(new PilotProfile(store).balance, 0);
});
