// The vendored Trystero carries our ICE-gathering patch (see scripts/vendor.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ICE_GATHER_TIMEOUT_MS, ICE_SETTLE_MS, patchTrysteroPeer } from '../../scripts/vendor.mjs';

test("Trystero's offer waits for late addresses and gives up sooner when none come", () => {
  const source = readFileSync('node_modules/@trystero-p2p/core/dist/peer.mjs', 'utf8');
  const patched = patchTrysteroPeer(source);
  assert.ok(patched.includes(`const iceCandidateSettleMs = ${ICE_SETTLE_MS};`));
  assert.ok(patched.includes(`const iceTimeout = ${ICE_GATHER_TIMEOUT_MS};`));
  assert.ok(ICE_SETTLE_MS >= 500, 'IPv6 and second-network addresses arrive a few hundred ms after the first');
  assert.ok(ICE_GATHER_TIMEOUT_MS < 15_000);
  assert.throws(() => patchTrysteroPeer('const iceTimeout = 1;'), /after a Trystero upgrade/);
});

test('the committed vendor bundle carries the ICE patch and exports the relay sockets', () => {
  const bundle = readFileSync('shared/vendor/trystero-nostr.mjs', 'utf8');
  // esbuild writes 6000 as 6e3: "var $o=6e3,Fo=700,Wo=5e3" (gather timeout, settle time, disconnect delay)
  const num = (n) => (n % 1000 === 0 ? `${n / 1000}e3` : String(n));
  assert.match(bundle, new RegExp(`=${num(ICE_GATHER_TIMEOUT_MS)},\\w+=${num(ICE_SETTLE_MS)},`));
  assert.match(bundle, /as getRelaySockets\b/);
});
