import assert from 'node:assert/strict';
import test from 'node:test';
import { runStats, shareUrl } from '../src/platform/StartNg.js';

test('ranked results use only the three declared whole-number stats', () => {
  assert.deepEqual(runStats({ distance: 1234.6, coins: 6, kills: 2, payout: 1000 }), {
    distance: 1235, coins: 6, kills: 2,
  });
  assert.deepEqual(runStats({ distance: 1e12, coins: -3, kills: NaN }), {
    distance: 1_000_000_000, coins: 0, kills: 0,
  });
});

test('sharing links to the start.ng game and uses the finished distance', () => {
  const url = new URL(shareUrl(1234.6));
  assert.equal(url.origin + url.pathname, 'https://x.com/intent/post');
  assert.equal(url.searchParams.get('url'), 'https://start.ng/games/sky-combat');
  assert.match(url.searchParams.get('text'), /1235 m/);
});
