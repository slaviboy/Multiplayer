// Invites that outlive the tab: who is the host when the link is opened again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InviteStore } from '../../shared/online/invites.js';

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

/** Tabs of one browser share `storage` and a clock. */
function browser() {
  const storage = memoryStorage();
  const clock = { t: 1_000_000 };
  const tab = (id, hidden = false) =>
    new InviteStore('game', { storage, now: () => clock.t, tab: id, hidden: () => hidden });
  return { storage, clock, tab };
}

test('the browser that created an invite is its host again; anyone else is the guest', () => {
  const b = browser();
  const first = b.tab('A');
  first.saveHost('s1', { char: 'fb', token: 'seat-token' });

  const reopened = b.tab('B'); // the tab was closed and the link opened again
  assert.equal(reopened.roleFor('s1'), 'host');
  assert.deepEqual(reopened.host('s1'), { char: 'fb', token: 'seat-token', at: b.clock.t });

  const friend = browser().tab('F');
  assert.equal(friend.roleFor('s1'), 'guest');
  assert.equal(friend.host('s1'), null);
});

test('a guest gets its token back in a new tab', () => {
  const b = browser();
  b.tab('A').saveGuest('s1', { token: 'tok', hostChar: 'wg' });
  const again = b.tab('B');
  assert.equal(again.roleFor('s1'), 'guest');
  assert.deepEqual(again.guest('s1'), { token: 'tok', hostChar: 'wg', at: b.clock.t });
});

test('while another tab is the live host, a second tab joins as the guest (testing in two tabs)', () => {
  const b = browser();
  const host = b.tab('A');
  host.saveHost('s1', { char: 'fb', token: null });
  host.claim('s1', 'host');
  assert.equal(b.tab('B').roleFor('s1'), 'guest');

  // the host tab keeps renewing: still the guest a minute later
  for (let i = 0; i < 30; i++) {
    b.clock.t += 2000;
    assert.equal(host.renew(), true);
  }
  assert.equal(b.tab('B').roleFor('s1'), 'guest');

  // the host tab is closed: its lease goes at once, so the link makes the next tab the host
  host.dropLease();
  assert.equal(b.tab('C').roleFor('s1'), 'host');
});

test("a host tab that stopped renewing is taken over; a background tab's lease lasts longer", () => {
  const b = browser();
  const host = b.tab('A');
  host.saveHost('s1', { char: 'fb' });
  host.claim('s1', 'host');
  b.clock.t += 7000; // crashed or killed without pagehide
  assert.equal(b.tab('B').roleFor('s1'), 'host');

  const bg = b.tab('H', true);
  bg.saveHost('s2', { char: 'wg' });
  bg.claim('s2', 'host');
  b.clock.t += 60_000; // timers of hidden tabs can run once a minute
  assert.equal(b.tab('B').roleFor('s2'), 'guest');
  b.clock.t += 40_000;
  assert.equal(b.tab('B').roleFor('s2'), 'host');
});

test('the newest tab playing a role wins; the older one learns it lost', () => {
  const b = browser();
  const older = b.tab('A');
  older.saveGuest('s1', { token: 't' });
  older.claim('s1', 'guest');
  b.clock.t += 500;
  const newer = b.tab('B');
  newer.claim('s1', 'guest');
  assert.equal(older.lost(), true);
  assert.equal(older.renew(), false, 'the older tab must step aside');
  assert.equal(newer.renew(), true);
  assert.equal(newer.lost(), false);

  // a host tab and a guest tab of the same browser don't push each other out
  const hostTab = b.tab('C');
  hostTab.saveHost('s1', { char: 'fb' });
  hostTab.claim('s1', 'host');
  assert.equal(newer.renew(), true);
  assert.equal(hostTab.renew(), true);
});

test('newestHost finds the link to reuse; forget and age remove invites', () => {
  const b = browser();
  const tab = b.tab('A');
  tab.saveHost('old', { char: 'fb', token: 'x' });
  b.clock.t += 60_000;
  tab.saveHost('new', { char: 'wg', token: 'y' });
  assert.equal(tab.newestHost().secret, 'new');
  assert.equal(tab.newestHost(30_000).secret, 'new');
  b.clock.t += 3 * 60 * 60 * 1000;
  assert.equal(tab.newestHost(2 * 60 * 60 * 1000), null, 'too old to reuse');
  assert.equal(tab.roleFor('new'), 'host', 'but the link still makes this browser the host');

  tab.forget('new');
  assert.equal(tab.host('new'), null);
  assert.equal(tab.roleFor('new'), 'guest');

  b.clock.t += 13 * 60 * 60 * 1000;
  tab.saveGuest('other', { token: 'z' }); // any write prunes expired invites
  assert.equal(tab.host('old'), null);
  assert.deepEqual(Object.keys(JSON.parse(b.storage.getItem('game:invites'))), ['other']);
});

test('without localStorage it still works within the tab', () => {
  const tab = new InviteStore('game', { storage: null, tab: 'A', hidden: () => false });
  tab.saveHost('s1', { char: 'fb', token: 't' });
  assert.equal(tab.roleFor('s1'), 'host');
  tab.claim('s1', 'host');
  assert.equal(tab.renew(), true);
});

test('broken stored data is ignored', () => {
  const b = browser();
  b.storage.setItem('game:invites', '{not json');
  const tab = b.tab('A');
  assert.equal(tab.roleFor('s1'), 'guest');
  tab.saveHost('s1', { char: 'fb' });
  assert.equal(tab.roleFor('s1'), 'host');
  b.storage.setItem('game:invites', JSON.stringify({ s1: 'nonsense', s2: { host: 5 } }));
  assert.equal(tab.roleFor('s1'), 'guest');
  assert.equal(tab.host('s2'), null);
});

test('a host tab that still runs keeps the role; one the phone killed gives it up', async () => {
  const b = browser();
  const old = b.tab('A', true); // in the background: its lease lasts 90 s
  old.saveHost('s1', { char: 'fb', token: 'seat-token' });
  old.claim('s1', 'host');
  old.watch(() => {}); // answers other tabs while it runs
  const reopened = b.tab('B');
  assert.equal(reopened.roleFor('s1'), 'guest', 'the lease alone says another tab hosts');
  assert.equal(await reopened.resolveRole('s1', 300), 'guest', 'and that tab answers');

  old.unwatch(); // killed, or frozen: no answer
  assert.equal(await reopened.resolveRole('s1', 100), 'host');
  assert.equal(await browser().tab('F').resolveRole('s1', 100), 'guest', 'another browser never asks');
});
