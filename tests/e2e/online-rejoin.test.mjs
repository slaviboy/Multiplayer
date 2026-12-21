// End-to-end: Stan & Lisa online when things go wrong. Closing a tab and opening
// the link again, a dropped connection, high ping with lost packets, two tabs of
// one browser. Needs Google Chrome and internet access (Nostr relays).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVEL_MAP, launchBrowser, openPage, startServer, waitForPlayableLevel, waitForState } from './helpers.mjs';

const GAME = 'games/stan-and-lisa/';

/** Main menu → "Play online" → Stan; returns the invite link. */
async function createInvite(page) {
  await waitForState(page, 'menu');
  await page.waitForFunction(() => {
    const m = Phaser.GAMES[0].state.states.menu;
    return m.templeHall && m.templeHall._olBtn;
  });
  await page.waitForTimeout(600); // menu fade-in
  const box = await page.evaluate(() => {
    const b = Phaser.GAMES[0].state.states.menu.templeHall._olBtn.getBounds();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  });
  await page.mouse.click(box.x, box.y);
  await page.locator('.ol-char').first().click();
  return page.locator('.ol-link').inputValue();
}

const connected = (page, timeout = 90_000) =>
  page.waitForFunction(() => window.__online && window.__online.connected && window.__online.myMain, null, { timeout });

const disconnected = (page, timeout = 30_000) =>
  page.waitForFunction(() => window.__online && !window.__online.connected, null, { timeout });

/** The host opens the level map and starts small_1; resolves when both can play. */
async function playLevel(host, guest) {
  await waitForState(host, ['menu', ...LEVEL_MAP], 30_000);
  await host.evaluate(() => {
    const g = Phaser.GAMES[0];
    if (g.state.current === 'menu') g.state.states.menu.startTemple(g.progress.get('temples')[0]);
  });
  await waitForState(host, LEVEL_MAP, 30_000);
  await host.waitForTimeout(500);
  await host.evaluate(() => {
    const g = Phaser.GAMES[0];
    const lvl = g.progress.get('temples')[0].levels.find((l) => l.filename.endsWith('/small_1.json'));
    g.state.states.levelMenu.startLevel({ data: lvl });
  });
  await Promise.all([waitForPlayableLevel(host), waitForPlayableLevel(guest)]);
}

const lisaX = () => Phaser.GAMES[0].level.pers2.sprite.x;

/** The guest walks Lisa right; the host must see her arrive where the guest has her. */
async function lisaStaysInSync(host, guest, settleMs = 600) {
  const before = await host.evaluate(lisaX);
  await guest.keyboard.down('KeyD');
  await guest.waitForTimeout(700);
  await guest.keyboard.up('KeyD');
  await host.waitForTimeout(settleMs);
  const onHost = await host.evaluate(lisaX);
  const onGuest = await guest.evaluate(lisaX);
  assert.ok(onHost - before > 40, `host sees Lisa move right (${before} → ${onHost})`);
  assert.ok(Math.abs(onHost - onGuest) < 24, `Lisa agrees on both screens (${onHost} vs ${onGuest})`);
}

test('closing the tab and opening the link again gets the same seat back', { timeout: 300_000 }, async () => {
  const server = await startServer();
  const browser = await launchBrowser();
  try {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    let host = await openPage(hostCtx, server.url + GAME);
    const link = await createInvite(host);
    let guest = await openPage(guestCtx, link);
    await Promise.all([connected(host), connected(guest)]);
    await playLevel(host, guest);

    // --- the guest closes the tab, then opens the link again: Lisa again, both in the level
    await guest.close();
    await disconnected(host);
    guest = await openPage(guestCtx, link);
    await Promise.all([connected(host), connected(guest)]);
    assert.equal(await guest.evaluate(() => window.__online.myMain), 'wg', 'the guest keeps Lisa');
    await Promise.all([waitForPlayableLevel(host), waitForPlayableLevel(guest)]);
    assert.equal(await guest.evaluate(() => window.__online.seq), await host.evaluate(() => window.__online.seq));
    await lisaStaysInSync(host, guest);

    // --- the host closes the tab, then opens the link again: host again, the guest comes back
    await host.close();
    await disconnected(guest);
    host = await openPage(hostCtx, link);
    await Promise.all([connected(host), connected(guest)]);
    assert.equal(await host.evaluate(() => window.__online.role), 'host', 'the browser that made the invite hosts it');
    assert.equal(await host.evaluate(() => window.__online.myMain), 'fb');
    await waitForState(guest, LEVEL_MAP, 30_000); // out of the level the old host page was in
    await playLevel(host, guest);

    // --- someone else with the link waits while the seat is taken, and gets it when it frees up
    const other = await openPage(await browser.newContext(), link);
    await other.locator('.ol-overlay', { hasText: 'full' }).waitFor({ timeout: 60_000 });
    assert.equal(await host.evaluate(() => window.__online.connected), true, 'the game goes on');
    await guest.close();
    await connected(other);
    assert.equal(await other.evaluate(() => window.__online.myMain), 'wg');
    await Promise.all([waitForPlayableLevel(host), waitForPlayableLevel(other)]);

    for (const page of [host, other]) assert.deepEqual(page.errors, [], 'no uncaught errors');
  } finally {
    await browser.close();
    server.stop();
  }
});

test('a dropped connection resumes the level where it was', { timeout: 240_000 }, async () => {
  const server = await startServer();
  const browser = await launchBrowser();
  try {
    const host = await openPage(await browser.newContext({ viewport: { width: 1280, height: 720 } }), server.url + GAME);
    const link = await createInvite(host);
    const guest = await openPage(await browser.newContext({ viewport: { width: 1280, height: 720 } }), link);
    await Promise.all([connected(host), connected(guest)]);
    await playLevel(host, guest);
    assert.equal(await host.evaluate(() => window.__online.link.fast), true, 'the fast channel is open');
    const seq = await host.evaluate(() => window.__online.seq);

    // --- the network goes silent both ways
    await host.evaluate(() => (window.__olNet = { blackhole: true }));
    await guest.evaluate(() => (window.__olNet = { blackhole: true }));
    // meanwhile the host's Stan picks up a diamond: the guest must learn it later
    const gem = await host.evaluate(() => {
      const l = Phaser.GAMES[0].level;
      const i = (l.diamonds || []).findIndex((d) => d.data.alive);
      if (i >= 0) l.diamonds[i].grabbed(l.pers1);
      return i;
    });
    // a few seconds of silence pause both games and say so
    await Promise.all(
      [host, guest].map((p) =>
        p.waitForFunction(() => window.__online.stalled && window.__online.paused, null, { timeout: 20_000 }),
      ),
    );
    await guest.locator('.ol-overlay').waitFor();

    // --- the connection breaks for good; the network comes back
    await host.evaluate(() => window.__online.link.drop());
    await host.evaluate(() => delete window.__olNet);
    await guest.evaluate(() => delete window.__olNet);

    // --- both carry on in the same level, unpaused, and nothing sent meanwhile was lost
    await Promise.all(
      [host, guest].map((p) =>
        p.waitForFunction(
          () => window.__online.connected && !window.__online.stalled && !window.__online.paused,
          null,
          { timeout: 90_000 },
        ),
      ),
    );
    assert.ok((await guest.evaluate(() => window.__online.link.resumes)) >= 1, 'the guest resumed the same game');
    assert.equal(await host.evaluate(() => window.__online.seq), seq, 'the host did not restart the level');
    assert.equal(await guest.evaluate(() => window.__online.seq), seq, 'nor the guest');
    assert.equal(await guest.locator('.ol-overlay').count(), 0, 'the overlay is gone');
    if (gem >= 0) {
      await guest.waitForFunction((i) => !Phaser.GAMES[0].level.diamonds[i].data.alive, gem, { timeout: 10_000 });
    }
    await lisaStaysInSync(host, guest);

    for (const page of [host, guest]) assert.deepEqual(page.errors, [], 'no uncaught errors');
  } finally {
    await browser.close();
    server.stop();
  }
});

test('high ping, jitter and lost packets: play stays in sync', { timeout: 240_000 }, async () => {
  const server = await startServer();
  const browser = await launchBrowser();
  // each way: 125 ms + up to 80 ms jitter, 5% of packets lost (a lost reliable
  // one holds back those behind it until it is sent again)
  const lag = () => (window.__olNet = { latency: 125, jitter: 80, loss: 0.05 });
  try {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await hostCtx.addInitScript(lag);
    await guestCtx.addInitScript(lag);
    const host = await openPage(hostCtx, server.url + GAME);
    const link = await createInvite(host);
    const guest = await openPage(guestCtx, link);
    await Promise.all([connected(host), connected(guest)]);
    await playLevel(host, guest);
    await host.waitForFunction(() => window.__online.link.rtt > 200, null, { timeout: 10_000 });

    await lisaStaysInSync(host, guest, 1500);

    // a death still ends the level on both screens
    await guest.evaluate(() => void Phaser.GAMES[0].level.pers2.kill());
    await Promise.all(
      [host, guest].map((p) =>
        p.waitForFunction(() => Phaser.GAMES[0].level.ended && Phaser.GAMES[0].level.GameOverMenu, null, {
          timeout: 15_000,
        }),
      ),
    );
    for (const page of [host, guest]) assert.deepEqual(page.errors, [], 'no uncaught errors');
  } finally {
    await browser.close();
    server.stop();
  }
});

test('the link opened in a second tab of the same browser joins as the guest', { timeout: 180_000 }, async () => {
  const server = await startServer();
  const browser = await launchBrowser();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const host = await openPage(ctx, server.url + GAME);
    const link = await createInvite(host);
    const tab = await openPage(ctx, link);
    await Promise.all([connected(host), connected(tab)]);
    assert.equal(await host.evaluate(() => window.__online.role), 'host');
    assert.equal(await tab.evaluate(() => window.__online.role), 'guest');
    assert.equal(await tab.evaluate(() => window.__online.myMain), 'wg');
    for (const page of [host, tab]) assert.deepEqual(page.errors, [], 'no uncaught errors');
  } finally {
    await browser.close();
    server.stop();
  }
});
