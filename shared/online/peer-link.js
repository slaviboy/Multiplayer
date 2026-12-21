// Two-player WebRTC link over Trystero (Nostr relays for signalling only).
//
// Roles: the *host* created the invite and waits; the *guest* opened the link.
//
// Handshake (protocol 2). The guest says hello {v, token, epoch, rx} to every peer
// that appears in the room, again every 2 s until one answers. The host answers
// welcome {token, epoch, rx, resume}, full or version. The seat (seatDecision) goes
// to the guest holding the seat's token, even while its old connection still looks
// alive: that's the same browser coming back in a new tab or after a reload. Anyone
// else with the link gets the seat only when the seat's guest has gone quiet.
// Browsers keep their tokens per invite in localStorage (invites.js), so closing
// the tab and opening the link again gets the seat back.
//
// Staying connected. Both sides send a heartbeat every second, which also measures
// the round trip. After 3 silent seconds the link is "stalled"; after 20 the
// partner is "away" and that connection is dropped, so Trystero builds a new one.
// Until connected, the room is joined again every 30 s, and at once when the page
// comes back to the front, the network changes, or the page wakes from a freeze. In
// the last two cases the relay sockets are reopened too: after a phone sleeps or
// switches networks they are often dead without knowing it. A guest never gives up
// on its own; after 15 s it says it's still trying.
//
// Messages. send() goes over Trystero's reliable, ordered data channel. With
// `reliable: true` each message is numbered and kept until the partner confirms
// it, then sent again after a reconnect, so nothing is lost or doubled while both
// pages stay open (`connected` then says `resumed`). sendFast() is for state sent
// many times a second: a second, unordered channel that doesn't resend, so one lost
// packet doesn't hold back the rest.
//
// Connecting fast. Trystero announces a few times in the first seconds after
// joining, then only once a minute. When a WebRTC attempt fails after the
// offer/answer exchange, Trystero gives up on it silently (~23 s), and the next try
// waits for the next announce. So we rejoin the room as soon as an attempt fails,
// which restarts the fast announces on both sides. ICE candidates travel inside the
// offer/answer (trickleIce: false), so a relay dropping or rate-limiting one of many
// small candidate messages can't leave a peer without the other's public address.
// The offer waits until no new address has come for a moment (scripts/vendor.mjs),
// which keeps the IPv6 and second-network addresses mobile networks often need.
//
// Without a TURN relay (ice.js), two networks that both map ports per destination
// can't connect at all. An attempt that fails after the exchange is reported as
// 'blocked', naming this side when this device's own candidates show such a NAT.
import { getRelaySockets, joinRoom, setClockOffsetMs } from '../vendor/trystero-nostr.mjs';
import { PROTOCOL_VERSION, createToken, isEnvelope, isFiniteNumber, isInt, randomId, roomFor } from './protocol.js';
import { measureClockOffset } from './server-time.js';
import { TURN_SERVERS } from './ice.js';

const HELLO_EVERY_MS = 2_000;
const HELLO_REFUSED_EVERY_MS = 5_000; // after "full": the seat may free up
const HEARTBEAT_MS = 1_000;
const WATCH_MS = 500;
export const STALL_MS = 3_000;
export const DEAD_MS = 20_000;
const SLOW_MS = 15_000;
const REJOIN_WAITING_MS = 30_000;
const REJOIN_MIN_GAP_MS = 2_000;
const ATTEMPT_MS = 25_000; // a connection attempt in progress is left alone this long
const FREEZE_MS = 15_000;
const RELAY_REOPEN_GAP_MS = 10_000;
const BYE_GRACE_MS = 250;
const MAX_RECEIVE_BYTES = 64 * 1024;
const FAST_CHANNEL_ID = 100;
const FAST_MAX_BUFFERED = 32 * 1024;
const OUTBOX_MAX = 1000;
const EARLY_MAX = 256;
const RESEND_MIN_MS = 2_000;
// Nostr relays for signalling. Trystero's default picks 5 from a long community
// list by app id, and some of those are dead. Each of these was checked to carry
// Trystero's signals between two browsers (two peers, one room, only that relay)
// within ~2 s. The first six are the ones older pages use, so a partner still
// running a cached page shares relays with us.
const RELAYS = [
  'wss://relay.grigic.org',
  'wss://nostr.christiansass.de',
  'wss://nostr.red5d.dev',
  'wss://cdn.satellite.earth',
  'wss://nos.lol',
  'wss://relay.layer.systems',
  'wss://relay.primal.net',
  'wss://relay.snort.social',
  'wss://nostr.mom',
];

// Link messages: PeerLink's own, never handed to the game.
const LINK_TYPES = new Set(['hello', 'welcome', 'full', 'version', 'replaced', 'hb', 'bye', 'r']);

// Trystero hands back the *same* room object while a room with that id is still
// joined, so a new link must wait until the previous one has really left.
const leaving = new Map(); // roomId -> Promise

// Connection diagnostics in the console: "[online +3.2s] ..." lines show where
// the time goes (relays, a WebRTC attempt failing, the handshake).
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const T0 = now();
const log = (...a) => console.info(`[online +${((now() - T0) / 1000).toFixed(1)}s]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const candidateTypes = (sdp) => {
  const n = {};
  for (const m of String(sdp || '').matchAll(/ typ (\w+)/g)) n[m[1]] = (n[m[1]] || 0) + 1;
  return JSON.stringify(n);
};

/**
 * Whether this device sits behind a NAT that gives every destination its own
 * public port (a "symmetric" NAT, common on mobile data). STUN servers then see
 * one local socket under several public ports, so its ICE candidates list more than
 * one server-reflexive port for the same public address on the same network.
 * Returns null when its candidates can't tell.
 */
export function strictNatFromSdp(sdp) {
  const ports = new Map();
  for (const raw of String(sdp || '').split(/\r?\n/)) {
    // component 1 only: another component is another local socket, with its own port
    const m = /^(?:a=)?candidate:\S+ 1 udp \d+ (\S+) (\d+) typ srflx(.*)$/i.exec(raw.trim());
    if (!m) continue;
    const net = (/ network-id (\d+)/.exec(m[3]) || [])[1] || '?';
    const key = `${net} ${m[1]}`;
    if (!ports.has(key)) ports.set(key, new Set());
    ports.get(key).add(m[2]);
  }
  if (!ports.size) return null;
  for (const set of ports.values()) if (set.size > 1) return true;
  return false;
}

/** NAT seen on this page's own connection attempts (see strictNatFromSdp). */
const nat = { strict: null };
/** Live links on this page, told when a connection attempt reaches a peer. */
const links = new Set();
let lastAttemptAt = -Infinity;

let pcCount = 0;
const LoggedPeerConnection =
  typeof RTCPeerConnection === 'undefined'
    ? undefined
    : class extends RTCPeerConnection {
        constructor(config) {
          super(config);
          const id = ++pcCount;
          this.addEventListener('connectionstatechange', () => log(`webrtc #${id} ${this.connectionState}`));
          this.addEventListener('icegatheringstatechange', () => {
            if (this.iceGatheringState !== 'complete') return;
            const sdp = this.localDescription && this.localDescription.sdp;
            log(`webrtc #${id} own candidates ${candidateTypes(sdp)}`);
            const strict = strictNatFromSdp(sdp);
            if (strict && !nat.strict) log('this network gives every destination its own port (strict NAT)');
            if (strict !== null) nat.strict = nat.strict || strict;
          });
        }

        async setRemoteDescription(desc) {
          log(`webrtc remote ${desc && desc.type}, candidates ${candidateTypes(desc && desc.sdp)}`);
          lastAttemptAt = now();
          links.forEach((link) => link.attemptStarted());
          return super.setRemoteDescription(desc);
        }
      };

/** Our fast channel on each peer connection (Trystero may reuse a connection across rejoins). */
const fastChannels = new WeakMap();
/**
 * Fast channels the partner has sent on. Each side opens its end on its own, and
 * whatever arrives before the other end exists is lost, so a channel is used only
 * once the partner has been heard on it; until then heartbeats go both ways.
 */
const fastProven = new WeakSet();

// The relays compare timestamps, so stamp and filter signals by the site's clock
// rather than this device's (see scripts/vendor.mjs). Asked once per page.
let clockSync = null;
function syncClock() {
  if (!clockSync) {
    clockSync = measureClockOffset().then((ms) => {
      if (ms === null) {
        log('server time unavailable, using this device clock');
        return;
      }
      setClockOffsetMs(ms);
      log(`device clock is ${Math.abs(ms / 1000).toFixed(1)}s ${ms > 0 ? 'behind' : 'ahead of'} the server`);
    });
  }
  return clockSync;
}

// After a freeze or a network change, relay WebSockets can look open while their
// connection is long gone. Closing them makes Trystero connect again, subscribe
// again and repeat its announcements.
let lastRelayReopenAt = -Infinity;
function reopenRelaySockets() {
  if (now() - lastRelayReopenAt < RELAY_REOPEN_GAP_MS) return;
  lastRelayReopenAt = now();
  let n = 0;
  for (const ws of Object.values(getRelaySockets() || {})) {
    if (ws && ws.readyState === 1) {
      try {
        ws.close();
        n++;
      } catch {
        /* already closing */
      }
    }
  }
  if (n) log(`reopening ${n} relay connection(s)`);
}

const netSim = () => {
  const s = globalThis.__olNet; // tests: { latency, jitter, loss, blackhole }
  return s && typeof s === 'object' ? s : null;
};

/**
 * Who gets the guest seat when a guest says hello:
 *   'resume' the seat's own guest (its token, or the same page) is back. It gets the
 *            seat even if its old connection still looks alive (a new tab of the
 *            same browser, a reload).
 *   'take'   a guest without the seat's token takes it: the seat is free, its guest
 *            has gone quiet, or it's held by a second tab of the host's own browser
 *            (testing) while someone from elsewhere arrives.
 *   'full'   someone else is playing in the seat right now.
 * @param {{token: string|null, partnerId: string|null, partnerLive: boolean, partnerLocal: boolean}} seat
 * @param {{token?: string|null, local?: boolean}} hello
 * @param {string} peerId
 */
export function seatDecision(seat, hello, peerId) {
  if (peerId && peerId === seat.partnerId) return 'resume';
  if (seat.token && hello.token === seat.token) return 'resume';
  if (!seat.partnerId || !seat.partnerLive) return 'take';
  if (seat.partnerLocal && !hello.local) return 'take';
  return 'full';
}

export class PeerLink {
  /**
   * @param {object} o
   * @param {string} o.appId        namespace, e.g. 'stan-and-lisa'
   * @param {string} o.secret       invite secret
   * @param {'host'|'guest'} o.role
   * @param {string|null} [o.token] guest: token from an earlier session (gets the seat back)
   * @param {boolean} [o.local]     guest: this browser also hosts the invite (a second tab, for testing)
   * @param {boolean} [o.reliable]  number messages and resend them after a reconnect (see above)
   * @param {(msg:object)=>void} o.onMessage   game messages (only from the partner, only once connected)
   * @param {(status:string, info?:object)=>void} o.onStatus
   *   Statuses: 'waiting' (host) | 'connecting' {slow?} (guest)
   *     | 'connected' {reconnect, resumed, token?} | 'away' {left?, silent?}
   *     | 'error' {reason: 'full'|'version'|'replaced'|'unsupported'}
   *   Events that leave the status as it is: 'stalled' and 'live' (silence while
   *   connected, and its end), 'found' (a connection attempt reached a peer),
   *   'blocked' {side: 'self'|'peer'} (an attempt failed: the networks can't connect
   *   directly), 'notice' {reason: 'version'} (host: an older page tried to join).
   */
  constructor({ appId, secret, role, token = null, local = false, reliable = false, onMessage, onStatus }) {
    this.appId = appId;
    this.secret = secret;
    this.role = role;
    this.token = token;
    this.local = !!local;
    this.reliable = !!reliable;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.epoch = randomId(9); // this link instance; a new page or link means a new epoch
    this.status = 'idle';
    this.closed = false;
    this.room = null;
    this.roomId = null;
    this.action = null;
    this.peers = new Set();
    this.partnerId = null;
    this.partnerEpoch = null;
    this.partnerLocal = false;
    this.everConnected = false;
    this.stalled = false;
    this.lastHeardAt = 0;
    this.srtt = null;
    this.rttVar = null;
    this.rtt = null;
    this.jitter = null;
    this.resumes = 0;
    this.failedAttempts = 0;
    this.refused = false;
    this.stopped = false; // a version mismatch: no point in trying further
    this.fresh = false; // ask the host to start the pairing afresh
    this.helloAt = new Map();
    this.versionTold = new Set();
    this.lastJoinAt = 0;
    this.rejoining = false;
    this.startedAt = 0;
    this.lastWatchAt = 0;
    this.hiddenAt = 0;
    this.slowSaid = false;
    this.foundAt = -Infinity;
    this.timers = [];
    this.listeners = [];
    // reliable mode
    this.txN = 0; // last number given to an outgoing message
    this.rxN = 0; // last number delivered from the partner, in order
    this.outbox = []; // [{ n, m, at }] not yet confirmed
    this.early = new Map(); // n -> message that came before the one before it
    this.overflowed = false;
    this.ackDue = false;
    // fast channel
    this.fast = null;
    this.fastPeer = null;
    // tests: simulated network
    this.simReliableAt = 0;
  }

  async start() {
    if (!LoggedPeerConnection) {
      this.setStatus('error', { reason: 'unsupported' });
      return;
    }
    links.add(this);
    this.startedAt = now();
    const [roomId] = await Promise.all([roomFor(this.appId, this.secret), syncClock()]);
    if (this.closed) return;
    this.roomId = roomId;
    this.listen();
    await this.joinRoom();
    if (this.closed) return;
    if (this.status === 'idle') this.setStatus(this.role === 'host' ? 'waiting' : 'connecting');
    this.lastWatchAt = now();
    this.timers.push(setInterval(() => this.watch(), WATCH_MS));
    this.timers.push(setInterval(() => this.heartbeat(), HEARTBEAT_MS));
  }

  async joinRoom() {
    const roomId = this.roomId;
    while (leaving.has(roomId)) await leaving.get(roomId);
    if (this.closed) return;
    this.lastJoinAt = now();
    log(`joining room as ${this.role}`);
    const room = joinRoom(
      {
        appId: this.appId,
        password: this.secret,
        maxReceiveBytes: MAX_RECEIVE_BYTES,
        trickleIce: false,
        rtcPolyfill: LoggedPeerConnection,
        relayConfig: { urls: RELAYS },
        ...(TURN_SERVERS.length ? { turnConfig: TURN_SERVERS } : {}),
      },
      roomId,
      { onJoinError: (details) => this.onJoinError(room, details) },
    );
    this.room = room;
    this.peers.clear();
    this.helloAt.clear();
    this.action = room.makeAction('m');
    this.action.onMessage = (data, meta) => room === this.room && this.receive(data, meta && meta.peerId);
    room.onPeerJoin = (peerId) => room === this.room && this.onPeerJoin(peerId);
    room.onPeerLeave = (peerId) => room === this.room && this.onPeerLeave(peerId);
  }

  onPeerJoin(peerId) {
    this.peers.add(peerId);
    log('peer joined');
    // Trystero built a new connection to the partner (the old one broke): carry on over it
    if (peerId === this.partnerId && this.status === 'connected') this.connectionRebuilt();
    // A guest greets every newcomer unless it's playing with a host that is still
    // answering: a new host page (the host reopened the link) may be the one to talk to.
    if (this.role === 'guest' && (this.status !== 'connected' || peerId === this.partnerId || this.stalled)) {
      this.sayHello(peerId);
    }
  }

  onPeerLeave(peerId) {
    this.peers.delete(peerId);
    this.helloAt.delete(peerId);
    if (peerId !== this.partnerId) return;
    this.toAway({});
    // Trystero's Nostr signalling doesn't announce again after a disconnect, so a
    // partner whose connection broke would wait for the next scheduled announce.
    lastAttemptAt = -Infinity;
    this.rejoin('the connection to the partner closed');
  }

  onJoinError(room, details) {
    if (room !== this.room) return;
    const error = (details && details.error) || '';
    // A wrong password means a stranger in the same room; ignore them.
    if (/password/i.test(error)) return;
    console.warn('[online] join error', details);
    if (/after exchanging SDP/i.test(error)) {
      this.failedAttempts++;
      if (this.status !== 'connected' && (this.failedAttempts >= 2 || nat.strict)) {
        this.emit('blocked', { side: nat.strict ? 'self' : 'peer', attempts: this.failedAttempts });
      }
    }
    if (this.status === 'connected') return;
    // A connection attempt failed: try again right away rather than waiting for
    // Trystero's next once-a-minute announce.
    lastAttemptAt = -Infinity;
    this.rejoin('connection attempt failed');
  }

  async rejoin(reason) {
    if (this.closed || this.rejoining || this.stopped || this.status === 'connected' || !this.roomId) return;
    if (now() - lastAttemptAt < ATTEMPT_MS) return; // an attempt is under way: don't cut it off
    this.rejoining = true;
    try {
      const wait = this.lastJoinAt + REJOIN_MIN_GAP_MS - now();
      if (wait > 0) await sleep(wait);
      if (this.closed || this.status === 'connected') return;
      log(`rejoining the room (${reason})`);
      await leaveRoom(this.roomId, this.room, 0);
      this.room = this.action = null;
      this.fast = null;
      await this.joinRoom();
    } finally {
      this.rejoining = false;
    }
  }

  // ---------------------------------------------------------------- page life

  listen() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const on = (target, type, fn) => {
      target.addEventListener(type, fn);
      this.listeners.push(() => target.removeEventListener(type, fn));
    };
    on(document, 'visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.hiddenAt = now();
        return;
      }
      const hiddenFor = this.hiddenAt ? now() - this.hiddenAt : 0;
      this.hiddenAt = 0;
      const long = hiddenFor > FREEZE_MS;
      this.wake(long ? `back after ${Math.round(hiddenFor / 1000)} s in the background` : 'back in front', long);
    });
    on(window, 'pageshow', (e) => {
      if (!e.persisted) return;
      this.toAway({});
      this.wake('restored from the back/forward cache', true);
    });
    on(window, 'online', () => this.wake('back online', true));
    on(window, 'pagehide', () => this.sayBye());
    const conn = typeof navigator !== 'undefined' ? navigator.connection : null;
    if (conn && typeof conn.addEventListener === 'function') {
      let type = conn.type;
      on(conn, 'change', () => {
        if (conn.type === type) return; // only a switch between networks, e.g. Wi-Fi <-> mobile data
        type = conn.type;
        this.wake(`network changed (${type || 'unknown'})`, true);
      });
    }
  }

  wake(reason, reopenRelays = false) {
    if (this.closed) return;
    log(`awake: ${reason}`);
    if (reopenRelays) {
      nat.strict = null; // perhaps another network now
      reopenRelaySockets();
    }
    if (this.status === 'connected') {
      // don't count the freeze as the partner's silence; give it a moment to answer
      this.lastHeardAt = Math.max(this.lastHeardAt, now() - STALL_MS);
      this.heartbeat();
      return;
    }
    if (this.stopped) return;
    if (this.role === 'guest') this.helloAll(now());
    this.rejoin(reason);
  }

  watch() {
    if (this.closed) return;
    const t = now();
    const gap = t - this.lastWatchAt;
    this.lastWatchAt = t;
    if (gap > FREEZE_MS) this.wake(`the page was frozen for ${Math.round(gap / 1000)} s`, true);
    if (this.status === 'connected') {
      const quiet = t - this.lastHeardAt;
      if (quiet >= DEAD_MS) return this.dropPartner(quiet);
      if (quiet >= STALL_MS && !this.stalled) {
        this.stalled = true;
        this.emit('stalled', { quiet: Math.round(quiet) });
      }
      if (this.stalled && this.role === 'guest') this.helloAll(t);
      if (this.ackDue) {
        this.ackDue = false;
        this.sendLinkMessage({ t: 'hb', a: this.rxN });
      }
      this.resendUnacked(t);
      return;
    }
    if (this.stopped) return;
    if (this.role === 'guest') {
      if (!this.everConnected && !this.slowSaid && this.status === 'connecting' && t - this.startedAt > SLOW_MS) {
        this.slowSaid = true;
        this.setStatus('connecting', { slow: true });
      }
      this.helloAll(t);
    }
    if (t - this.lastJoinAt > REJOIN_WAITING_MS) this.rejoin('still waiting');
  }

  attemptStarted() {
    if (this.closed || this.status === 'connected') return;
    const t = now();
    if (t - this.foundAt < 10_000) return;
    this.foundAt = t;
    this.emit('found');
  }

  // ---------------------------------------------------------------- handshake

  helloMessage() {
    return {
      t: 'hello',
      v: PROTOCOL_VERSION,
      role: 'guest',
      token: this.token,
      epoch: this.epoch,
      rx: this.rxN,
      ...(this.local ? { local: true } : {}),
      ...(this.fresh || this.overflowed ? { fresh: true } : {}),
    };
  }

  welcomeMessage(resume) {
    return { t: 'welcome', v: PROTOCOL_VERSION, token: this.token, epoch: this.epoch, rx: this.rxN, resume: !!resume };
  }

  sayHello(peerId) {
    if (this.stopped) return;
    this.helloAt.set(peerId, now());
    this.sendTo(peerId, this.helloMessage());
  }

  helloAll(t) {
    const every = this.refused ? HELLO_REFUSED_EVERY_MS : HELLO_EVERY_MS;
    for (const peerId of this.peers) if (t - (this.helloAt.get(peerId) || 0) >= every) this.sayHello(peerId);
  }

  receive(data, peerId) {
    if (this.closed || !peerId || !isEnvelope(data)) return;
    const fromPartner = peerId === this.partnerId;
    if (fromPartner) this.heard();
    switch (data.t) {
      case 'hello':
        return this.onHello(data, peerId);
      case 'welcome':
        return this.onWelcome(data, peerId);
      case 'full':
        return this.onFull();
      case 'version':
        return this.onVersion();
      case 'replaced':
        return fromPartner ? this.onReplaced() : undefined;
    }
    if (!fromPartner || this.status !== 'connected') return;
    if (data.t === 'hb') return this.onHeartbeat(data, peerId);
    if (data.t === 'bye') return this.toAway({ left: true });
    if (data.t === 'r') return this.onReliable(data);
    this.deliver(data);
  }

  onHello(msg, peerId) {
    if (msg.v !== PROTOCOL_VERSION) return this.otherVersion(msg, peerId);
    if (this.role !== 'host' || msg.role !== 'guest') return;
    const decision = seatDecision(
      { token: this.token, partnerId: this.partnerId, partnerLive: this.partnerLive(), partnerLocal: this.partnerLocal },
      msg,
      peerId,
    );
    if (decision === 'full') {
      log('someone else tried to join; the seat is taken');
      this.sendTo(peerId, { t: 'full' });
      return;
    }
    const old = this.partnerId;
    if (decision === 'take' || !this.token) this.token = createToken();
    if (old && old !== peerId) {
      log('the seat moves to another tab or device');
      this.sendTo(old, { t: 'replaced' });
    }
    const duplicate =
      peerId === old && this.status === 'connected' && msg.epoch === this.partnerEpoch && !msg.fresh;
    this.partnerId = peerId;
    this.partnerLocal = !!msg.local;
    if (duplicate) {
      // the guest we're playing with said hello again (its connection broke, or it
      // went quiet): same game, carry on. It drops what arrives before this welcome,
      // so send again what it hasn't confirmed.
      this.ack(msg.rx);
      this.sendTo(peerId, this.welcomeMessage(true));
      this.flushOutbox();
      return;
    }
    const resumed =
      decision === 'resume' &&
      this.everConnected &&
      typeof msg.epoch === 'string' &&
      msg.epoch === this.partnerEpoch &&
      !msg.fresh &&
      !this.overflowed;
    this.pair(msg.epoch, resumed, msg.rx);
    this.sendTo(peerId, this.welcomeMessage(resumed));
    if (resumed) this.flushOutbox();
    this.connected({ reconnect: this.everConnected, resumed });
  }

  onWelcome(msg, peerId) {
    if (this.role !== 'guest' || msg.v !== PROTOCOL_VERSION || typeof msg.token !== 'string') return;
    if (this.status === 'connected') {
      // Another host page answered: switch only when ours has gone quiet (it was
      // closed or frozen, and the host opened the link again).
      if (peerId !== this.partnerId && !this.stalled) return;
      if (peerId === this.partnerId && msg.epoch === this.partnerEpoch) return; // the same answer again
    }
    const resumed = !!msg.resume && this.everConnected && msg.epoch === this.partnerEpoch;
    if (msg.resume && !resumed) {
      // the host would carry on, but this page lost track: ask to start afresh
      this.fresh = true;
      this.sayHello(peerId);
      return;
    }
    this.partnerId = peerId;
    this.token = msg.token;
    this.refused = false;
    this.pair(msg.epoch, resumed, msg.rx);
    if (resumed) this.flushOutbox();
    this.connected({ reconnect: this.everConnected, resumed, token: msg.token });
  }

  /** Starts sending to a partner: carries on the numbering after a resume, starts afresh otherwise. */
  pair(epoch, resumed, rx) {
    if (resumed) {
      this.ack(rx);
    } else {
      this.outbox = [];
      this.txN = 0;
      this.rxN = 0;
      this.early.clear();
      this.overflowed = false;
    }
    this.fresh = false;
    this.partnerEpoch = typeof epoch === 'string' ? epoch : null;
  }

  connected(info) {
    lastAttemptAt = -Infinity; // that attempt is over: a later rejoin needn't wait for it
    this.everConnected = true;
    this.stalled = false;
    this.failedAttempts = 0;
    this.slowSaid = false;
    this.lastHeardAt = now();
    if (info.resumed) this.resumes++;
    this.openFast();
    this.setStatus('connected', info);
    this.heartbeat();
  }

  connectionRebuilt() {
    log('the connection to the partner was rebuilt');
    this.fast = null;
    this.openFast();
    this.flushOutbox();
    this.heard();
  }

  onFull() {
    if (this.role !== 'guest' || this.status === 'connected' || this.refused) return;
    this.refused = true;
    this.setStatus('error', { reason: 'full' });
  }

  otherVersion(msg, peerId) {
    if (!this.versionTold.has(peerId)) {
      this.versionTold.add(peerId);
      // protocol 1 pages stop at a hello of another version; protocol 2 reads "version"
      this.sendTo(peerId, { t: 'hello', v: PROTOCOL_VERSION, role: this.role, token: null });
      this.sendTo(peerId, { t: 'version', v: PROTOCOL_VERSION });
    }
    if (this.role === 'guest' && msg.role === 'host') this.onVersion();
    else if (this.role === 'host') this.emit('notice', { reason: 'version' });
  }

  onVersion() {
    if (this.role !== 'guest' || this.status === 'connected' || this.stopped) return;
    this.stopped = true;
    this.setStatus('error', { reason: 'version' });
  }

  onReplaced() {
    if (this.role !== 'guest') return;
    log('another tab or device took this seat');
    this.setStatus('error', { reason: 'replaced' });
    this.close({ bye: false });
  }

  // ---------------------------------------------------------------- liveness

  heard() {
    this.lastHeardAt = now();
    if (this.stalled && this.status === 'connected') {
      this.stalled = false;
      this.emit('live');
    }
  }

  partnerLive() {
    return this.status === 'connected' && now() - this.lastHeardAt < STALL_MS;
  }

  heartbeat() {
    if (this.closed || this.status !== 'connected' || !this.partnerId) return;
    this.ackDue = false;
    const ch = this.fast;
    // show the partner that our end of the fast channel is open (see fastProven)
    if (ch && ch.readyState === 'open' && !fastProven.has(ch)) this.transmitFast(ch, { t: 'hb', a: this.rxN });
    this.sendLinkMessage({ t: 'hb', a: this.rxN, s: Math.floor(now() * 10) / 10 });
  }

  onHeartbeat(msg) {
    if (isInt(msg.a)) this.ack(msg.a);
    if (isFiniteNumber(msg.s)) this.sendLinkMessage({ t: 'hb', a: this.rxN, e: msg.s });
    if (isFiniteNumber(msg.e)) this.sampleRtt(Math.max(0, now() - msg.e)); // our own stamp, rounded down
  }

  sampleRtt(ms) {
    if (!(ms >= 0 && ms < 60_000)) return;
    if (this.srtt === null) {
      this.srtt = ms;
      this.rttVar = ms / 2;
    } else {
      this.rttVar = 0.75 * this.rttVar + 0.25 * Math.abs(this.srtt - ms);
      this.srtt = 0.875 * this.srtt + 0.125 * ms;
    }
    this.rtt = Math.round(this.srtt);
    this.jitter = Math.round(this.rttVar);
  }

  toAway(info = {}) {
    if (this.status !== 'connected') return;
    this.stalled = false;
    this.fast = null;
    this.setStatus('away', info);
  }

  partnerConnection() {
    try {
      return (this.room && this.partnerId && this.room.getPeers()[this.partnerId]) || null;
    } catch {
      return null;
    }
  }

  dropPartner(quiet) {
    log(`no word from the partner for ${Math.round(quiet / 1000)} s; dropping that connection`);
    const pc = this.partnerConnection();
    this.toAway({ silent: true });
    try {
      if (pc) pc.close();
    } catch {
      /* already closed */
    }
    lastAttemptAt = -Infinity;
    this.rejoin('connection dropped');
  }

  /** Tests: break the connection to the partner the way a network failure would. */
  debugDrop() {
    const pc = this.partnerConnection();
    if (pc) pc.close();
  }

  // ---------------------------------------------------------------- sending

  setStatus(status, info = {}) {
    if (this.closed) return;
    this.status = status;
    log(`status ${status}`, describe(info));
    this.onStatus && this.onStatus(status, info);
  }

  emit(event, info = {}) {
    if (this.closed) return;
    log(event, describe(info));
    this.onStatus && this.onStatus(event, info);
  }

  deliver(msg) {
    try {
      this.onMessage && this.onMessage(msg);
    } catch (err) {
      console.error('[online] message handler failed', err);
    }
  }

  sendTo(peerId, msg) {
    this.transmit(peerId, msg);
  }

  /** Over Trystero's reliable, ordered channel (tests may slow it down: window.__olNet). */
  transmit(peerId, msg) {
    const action = this.action;
    if (!action || !peerId) return;
    const go = () => action.send(msg, { target: peerId }).catch(() => {});
    const sim = netSim();
    if (!sim) return go();
    if (sim.blackhole) return;
    let at = now() + (sim.latency || 0) + Math.random() * (sim.jitter || 0);
    // a lost packet is sent again a round trip later, and everything behind it waits
    if (Math.random() < (sim.loss || 0)) at += 2 * (sim.latency || 0) + 200;
    at = Math.max(at, this.simReliableAt);
    this.simReliableAt = at;
    setTimeout(() => this.action === action && go(), at - now());
  }

  transmitFast(ch, msg) {
    let data;
    try {
      data = JSON.stringify(msg);
    } catch {
      return;
    }
    const go = () => {
      if (ch.readyState !== 'open') return;
      try {
        ch.send(data);
      } catch {
        /* closing */
      }
    };
    const sim = netSim();
    if (!sim) return go();
    if (sim.blackhole || Math.random() < (sim.loss || 0)) return;
    setTimeout(go, (sim.latency || 0) + Math.random() * (sim.jitter || 0));
  }

  /** Link messages (heartbeats) go over the fast channel when it's open. */
  sendLinkMessage(msg) {
    const ch = this.fastChannel();
    if (ch) this.transmitFast(ch, msg);
    else this.transmit(this.partnerId, msg);
  }

  /**
   * Sends a game message to the partner. Without `reliable`, returns false when
   * there is no live partner. With it, the message is queued and delivered once,
   * in order, when the partner is reachable again (true once a partner was ever
   * connected).
   */
  send(msg) {
    if (this.closed) return false;
    if (!this.reliable) {
      if (this.status !== 'connected' || !this.partnerId) return false;
      this.transmit(this.partnerId, msg);
      return true;
    }
    if (!this.everConnected) return false;
    const entry = { n: ++this.txN, m: msg, at: 0 };
    this.outbox.push(entry);
    if (this.outbox.length > OUTBOX_MAX) {
      this.outbox.shift();
      this.overflowed = true; // the partner can't get everything any more: start afresh on the next connect
    }
    if (this.status === 'connected' && this.partnerId) {
      entry.at = now();
      this.transmit(this.partnerId, { t: 'r', n: entry.n, m: msg });
    }
    return true;
  }

  /**
   * Sends state that is sent many times a second: over the unordered channel that
   * doesn't resend (falls back to the reliable one until it opens). Skips the
   * message when the channel is congested. Returns false when nothing was sent.
   */
  sendFast(msg) {
    if (this.closed || this.status !== 'connected' || !this.partnerId) return false;
    const ch = this.fastChannel();
    if (!ch) {
      this.transmit(this.partnerId, msg);
      return true;
    }
    if (ch.bufferedAmount > FAST_MAX_BUFFERED) return false;
    this.transmitFast(ch, msg);
    return true;
  }

  fastChannel() {
    const ch = this.fast;
    return ch && ch.readyState === 'open' && this.fastPeer === this.partnerId && fastProven.has(ch) ? ch : null;
  }

  /** Whether the fast channel to the partner is open. */
  get fastOpen() {
    return !!this.fastChannel();
  }

  openFast() {
    const peerId = this.partnerId;
    const pc = this.partnerConnection();
    if (!pc || typeof pc.createDataChannel !== 'function') return;
    let ch = fastChannels.get(pc);
    if (!ch || ch.readyState === 'closing' || ch.readyState === 'closed') {
      try {
        // both sides create it with the same id: no negotiation, unordered, never resent
        ch = pc.createDataChannel('fast', { negotiated: true, id: FAST_CHANNEL_ID, ordered: false, maxRetransmits: 0 });
      } catch (err) {
        log(`no fast channel (${(err && err.message) || err})`);
        return;
      }
      fastChannels.set(pc, ch);
    }
    ch.onmessage = (e) => this.receiveFast(e.data, peerId, ch);
    this.fast = ch;
    this.fastPeer = peerId;
  }

  receiveFast(data, peerId, ch) {
    if (this.closed || peerId !== this.partnerId || typeof data !== 'string' || data.length > MAX_RECEIVE_BYTES) return;
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (!isEnvelope(msg)) return;
    fastProven.add(ch);
    this.heard();
    if (this.status !== 'connected') return;
    if (msg.t === 'hb') return this.onHeartbeat(msg);
    if (LINK_TYPES.has(msg.t)) return;
    this.deliver(msg);
  }

  // ---------------------------------------------------------------- reliable mode

  onReliable(d) {
    if (!this.reliable || !isInt(d.n) || d.n < 1 || !isEnvelope(d.m) || LINK_TYPES.has(d.m.t)) return;
    this.ackDue = true;
    if (d.n <= this.rxN) return; // had it already
    if (d.n > this.rxN + 1) {
      if (this.early.size < EARLY_MAX) this.early.set(d.n, d.m);
      return;
    }
    this.rxN = d.n;
    this.deliver(d.m);
    while (this.early.has(this.rxN + 1)) {
      const m = this.early.get(this.rxN + 1);
      this.early.delete(this.rxN + 1);
      this.rxN += 1;
      this.deliver(m);
    }
  }

  ack(a) {
    if (!isInt(a) || a > this.txN) return;
    while (this.outbox.length && this.outbox[0].n <= a) this.outbox.shift();
  }

  flushOutbox() {
    if (!this.reliable || !this.partnerId) return;
    const t = now();
    for (const e of this.outbox) {
      e.at = t;
      this.transmit(this.partnerId, { t: 'r', n: e.n, m: e.m });
    }
  }

  resendUnacked(t) {
    if (!this.reliable || !this.outbox.length) return;
    const rto = Math.max(RESEND_MIN_MS, 3 * (this.srtt || 300) + 4 * (this.rttVar || 100));
    if (t - this.outbox[0].at < rto) return;
    log(`resending ${this.outbox.length} unconfirmed message(s)`);
    this.flushOutbox();
  }

  // ---------------------------------------------------------------- closing

  sayBye() {
    if (this.status !== 'connected' || !this.partnerId || !this.action) return;
    try {
      this.action.send({ t: 'bye' }, { target: this.partnerId }).catch(() => {});
    } catch {
      /* going away anyway */
    }
  }

  close({ bye = true } = {}) {
    if (this.closed) return;
    const connected = this.status === 'connected' && !!this.partnerId;
    if (bye && connected) this.sayBye();
    this.closed = true;
    links.delete(this);
    this.timers.forEach((id) => {
      clearTimeout(id);
      clearInterval(id);
    });
    this.listeners.forEach((off) => off());
    this.listeners = [];
    // Give a bye a moment to leave before the channel closes.
    leaveRoom(this.roomId, this.room, bye && connected ? BYE_GRACE_MS : 0);
  }
}

function describe(info) {
  const parts = Object.entries(info || {})
    .filter(([, v]) => v !== undefined && v !== false && v !== null)
    .map(([k, v]) => (v === true ? k : `${k}=${k === 'token' ? '…' : v}`));
  return parts.join(' ');
}

function leaveRoom(roomId, room, delayMs) {
  if (!room) return Promise.resolve();
  const done = (async () => {
    if (delayMs) await sleep(delayMs);
    try {
      await room.leave();
    } catch {
      /* already gone */
    }
  })();
  const entry = done.finally(() => {
    if (leaving.get(roomId) === entry) leaving.delete(roomId);
  });
  leaving.set(roomId, entry);
  return entry;
}
