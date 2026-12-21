// Invites that outlive the tab.
//
// Every browser remembers, per game, the invites it took part in. They're kept in
// localStorage, so every tab of the site sees them, even after the tab that made
// them is closed:
//   * as host: the character it chose and the seat token it gave its guest;
//   * as guest: the token the host gave it, and the host's character.
// Opening the link again (in a new tab, after closing the old one, after a
// reload) looks the invite up here. The browser that created the invite is the
// host again, with the same seat token, so its guest is welcomed back. Anyone else
// is the guest, and a returning guest presents its token to get its seat back.
//
// A lease says which tab of this browser is playing an invite right now, one per
// role. The live tab renews it every couple of seconds. A tab that opens the link
// while another tab of the same browser is the live host becomes the guest
// instead, so testing with two tabs still works. A background tab can't renew
// often, so its lease lasts longer; to tell such a tab from one the phone has
// killed, the new tab asks over a BroadcastChannel, and only a running tab answers.
// When a newer tab takes the same role, the older one steps aside ("continues in
// another tab").
//
// Nothing here is secret beyond what the link already holds. Entries go away 12
// hours after they were last used.

const MAX_AGE_MS = 12 * 60 * 60 * 1000;
export const LEASE_RENEW_MS = 2000;
const LEASE_TTL_MS = 6000; // a visible tab renews every 2 s
const LEASE_TTL_HIDDEN_MS = 90_000; // background tabs' timers may run once a minute
const PING_TIMEOUT_MS = 600;

const randomTab = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

function defaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null; // storage blocked: invites just don't outlive the tab
  }
}

export class InviteStore {
  /**
   * @param {string} appId  game id; also the storage namespace
   * @param {object} [o]
   * @param {Storage|null} [o.storage]
   * @param {() => number} [o.now]
   * @param {string} [o.tab]       this tab's id
   * @param {() => boolean} [o.hidden]  whether this tab is in the background
   */
  constructor(appId, o = {}) {
    this.key = `${appId}:invites`;
    this.storage = 'storage' in o ? o.storage : defaultStorage();
    this.now = o.now || Date.now;
    this.tab = o.tab || randomTab();
    this.hidden = o.hidden || (() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
    this.memory = {}; // used when localStorage is unavailable
    this.claimed = null; // { secret, role, since }
    this.watchers = [];
  }

  // ---------------------------------------------------------------- storage

  readAll() {
    if (!this.storage) return this.memory;
    try {
      const data = JSON.parse(this.storage.getItem(this.key));
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch {
      return {};
    }
  }

  writeAll(data) {
    const now = this.now();
    for (const [secret, rec] of Object.entries(data)) {
      if (!rec || typeof rec !== 'object' || now - lastUsed(rec) > MAX_AGE_MS) delete data[secret];
    }
    if (!this.storage) {
      this.memory = data;
      return;
    }
    try {
      this.storage.setItem(this.key, JSON.stringify(data));
    } catch {
      /* full or blocked: keep playing without it */
    }
  }

  update(secret, fn) {
    const data = this.readAll();
    const rec = data[secret] && typeof data[secret] === 'object' ? data[secret] : {};
    fn(rec);
    data[secret] = rec;
    this.writeAll(data);
    return rec;
  }

  get(secret) {
    const rec = this.readAll()[secret];
    if (!rec || typeof rec !== 'object' || this.now() - lastUsed(rec) > MAX_AGE_MS) return null;
    return rec;
  }

  // ---------------------------------------------------------------- records

  /** This browser's host record for an invite: `{ char, token, at }`, or null. */
  host(secret) {
    const rec = this.get(secret);
    return rec && rec.host && typeof rec.host === 'object' ? rec.host : null;
  }

  /** This browser's guest record: `{ token, hostChar, at }`, or null. */
  guest(secret) {
    const rec = this.get(secret);
    return rec && rec.guest && typeof rec.guest === 'object' ? rec.guest : null;
  }

  saveHost(secret, { char = null, token = null } = {}) {
    this.update(secret, (rec) => {
      rec.host = { char, token, at: this.now() };
    });
  }

  saveGuest(secret, { token = null, hostChar = null } = {}) {
    this.update(secret, (rec) => {
      rec.guest = { token, hostChar, at: this.now() };
    });
  }

  /** Leave for good: drop the invite from this browser (both roles). */
  forget(secret) {
    const data = this.readAll();
    delete data[secret];
    this.writeAll(data);
    if (this.claimed && this.claimed.secret === secret) this.claimed = null;
  }

  /** The newest invite this browser hosted and used within `withinMs`: `{ secret, char, token, at }`. */
  newestHost(withinMs = MAX_AGE_MS) {
    let best = null;
    const now = this.now();
    for (const [secret, rec] of Object.entries(this.readAll())) {
      const h = rec && rec.host;
      if (!h || typeof h !== 'object') continue;
      const at = Math.max(h.at || 0, (rec.leases && rec.leases.host && rec.leases.host.at) || 0);
      if (now - at > withinMs) continue;
      if (!best || at > best.at) best = { secret, char: h.char, token: h.token, at };
    }
    return best;
  }

  // ---------------------------------------------------------------- leases

  liveLease(lease) {
    if (!lease || typeof lease !== 'object') return false;
    const ttl = lease.hidden ? LEASE_TTL_HIDDEN_MS : LEASE_TTL_MS;
    return this.now() - (lease.at || 0) < ttl;
  }

  /**
   * Which role this browser plays when it opens the link to `secret`: the host
   * when it created the invite and no other tab of it is the live host;
   * otherwise the guest.
   */
  roleFor(secret) {
    const rec = this.get(secret);
    if (!rec || !rec.host) return 'guest';
    const lease = rec.leases && rec.leases.host;
    if (lease && lease.tab !== this.tab && this.liveLease(lease)) return 'guest';
    return 'host';
  }

  /**
   * Like roleFor, but when another tab of this browser holds the host lease, asks
   * whether that tab still runs. One the phone killed in the background, or one
   * frozen there, doesn't answer: then this tab hosts again (the old one steps aside
   * if it ever wakes, as the newer claim wins).
   */
  async resolveRole(secret, timeoutMs = PING_TIMEOUT_MS) {
    const role = this.roleFor(secret);
    if (role === 'host' || !this.host(secret)) return role;
    return (await this.ping(secret, 'host', timeoutMs)) ? 'guest' : 'host';
  }

  /** Whether a running tab of this browser plays `role` in `secret`. True when it can't ask. */
  ping(secret, role, timeoutMs = PING_TIMEOUT_MS) {
    if (typeof BroadcastChannel !== 'function') return Promise.resolve(true);
    return new Promise((resolve) => {
      let ch;
      try {
        ch = new BroadcastChannel(this.key);
      } catch {
        resolve(true);
        return;
      }
      const id = randomTab();
      const done = (alive) => {
        clearTimeout(timer);
        ch.close();
        resolve(alive);
      };
      const timer = setTimeout(() => done(false), timeoutMs);
      ch.onmessage = (e) => {
        const d = e.data;
        if (d && d.a === 'alive' && d.id === id) done(true);
      };
      ch.postMessage({ q: 'alive?', id, secret, role });
    });
  }

  /** This tab now plays `role` in `secret`; the newest claim wins. */
  claim(secret, role) {
    const now = this.now();
    this.claimed = { secret, role, since: now };
    this.writeLease(now);
  }

  writeLease(now) {
    const { secret, role, since } = this.claimed;
    this.update(secret, (rec) => {
      rec.leases = rec.leases && typeof rec.leases === 'object' ? rec.leases : {};
      rec.leases[role] = { tab: this.tab, since, at: now, hidden: !!this.hidden() };
    });
  }

  /** True when another tab has since claimed the same role in the same invite. */
  lost() {
    const c = this.claimed;
    if (!c) return false;
    const rec = this.get(c.secret);
    const lease = rec && rec.leases && rec.leases[c.role];
    return !!(lease && lease.tab !== this.tab && lease.since > c.since && this.liveLease(lease));
  }

  /** Keeps this tab's lease fresh. Returns false when another tab took over. */
  renew() {
    if (!this.claimed) return true;
    if (this.lost()) return false;
    this.writeLease(this.now());
    return true;
  }

  /** Gives up this tab's lease (leaving). */
  release() {
    this.dropLease();
    this.claimed = null;
  }

  /** Clears this tab's lease from storage but remembers the claim (the page may come back from the back/forward cache). */
  dropLease() {
    const c = this.claimed;
    if (!c) return;
    const rec = this.get(c.secret);
    const lease = rec && rec.leases && rec.leases[c.role];
    if (lease && lease.tab === this.tab) {
      this.update(c.secret, (r) => {
        if (r.leases) delete r.leases[c.role];
      });
    }
  }

  /**
   * Renews the lease while the page is open and calls `onLost` once when another
   * tab of this browser takes the same role. Returns a stop function.
   */
  watch(onLost) {
    this.unwatch();
    this.answerPings();
    if (typeof window === 'undefined') return () => this.unwatch();
    let done = false;
    const check = () => {
      if (done || !this.claimed) return;
      if (!this.renew()) {
        done = true;
        this.claimed = null;
        this.unwatch();
        onLost();
      }
    };
    const onStorage = (e) => {
      if (e.key === this.key && this.lost()) check();
    };
    // a closing page frees its lease at once, so the link opened again right away finds it free
    const onHide = () => this.dropLease();
    const onShow = (e) => e.persisted && check();
    const onVisible = () => check();
    const timer = setInterval(check, LEASE_RENEW_MS);
    window.addEventListener('storage', onStorage);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', onShow);
    document.addEventListener('visibilitychange', onVisible);
    this.watchers.push(
      () => clearInterval(timer),
      () => window.removeEventListener('storage', onStorage),
      () => window.removeEventListener('pagehide', onHide),
      () => window.removeEventListener('pageshow', onShow),
      () => document.removeEventListener('visibilitychange', onVisible),
    );
    return () => this.unwatch();
  }

  /** Answers other tabs asking whether this one still plays its claim (see ping). */
  answerPings() {
    if (typeof BroadcastChannel !== 'function') return;
    let ch;
    try {
      ch = new BroadcastChannel(this.key);
    } catch {
      return;
    }
    ch.onmessage = (e) => {
      const d = e.data;
      const c = this.claimed;
      if (d && d.q === 'alive?' && c && d.secret === c.secret && d.role === c.role) {
        ch.postMessage({ a: 'alive', id: d.id });
      }
    };
    this.watchers.push(() => ch.close());
  }

  unwatch() {
    this.watchers.forEach((off) => off());
    this.watchers = [];
  }
}

function lastUsed(rec) {
  let at = 0;
  for (const part of [rec.host, rec.guest]) if (part && part.at > at) at = part.at;
  for (const lease of Object.values((rec.leases && typeof rec.leases === 'object' && rec.leases) || {})) {
    if (lease && lease.at > at) at = lease.at;
  }
  return at;
}

// ---------------------------------------------------------------- address bar

/** Shows `#g=<secret>` in the address bar, so a reload or a reopened tab lands back in the game. */
export function showInviteInAddressBar(secret) {
  try {
    history.replaceState(history.state, '', `${location.pathname}${location.search}#g=${secret}`);
  } catch {
    /* sandboxed */
  }
}

/** Takes the invite out of the address bar (after leaving). */
export function clearInviteFromAddressBar() {
  try {
    if (location.hash) history.replaceState(history.state, '', `${location.pathname}${location.search}`);
  } catch {
    /* sandboxed */
  }
}
