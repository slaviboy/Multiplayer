// PeerLink's handshake, seat rule and reliable messages, over a fake channel
// (no WebRTC, no relays). The browser tests cover the real thing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PeerLink, seatDecision, strictNatFromSdp } from '../../shared/online/peer-link.js';

console.info = () => {}; // the link's connection diagnostics

/**
 * A room on a fake network: links added with join() see each other under the
 * given peer ids. Messages queue until pump(); `drop` loses them on the way.
 */
function room() {
  const net = { queue: [], links: new Map(), drop: false };
  net.join = (id, role, opts = {}) => {
    const link = new PeerLink({
      appId: 'test',
      secret: 'secret',
      role,
      reliable: true,
      onMessage: (m) => link.got.push(m),
      onStatus: (s, info) => link.events.push([s, info]),
      ...opts,
    });
    link.got = [];
    link.events = [];
    link.id = id;
    link.action = {
      send(msg, { target }) {
        if (!net.drop && !link.closed) net.queue.push({ from: id, to: target, msg: JSON.parse(JSON.stringify(msg)) });
        return Promise.resolve();
      },
    };
    net.links.set(id, link);
    return link;
  };
  /** Introduces two peers to each other, as Trystero's onPeerJoin does. */
  net.meet = (a, b) => {
    a.onPeerJoin(b.id);
    b.onPeerJoin(a.id);
  };
  net.pump = () => {
    for (let i = 0; i < 10_000 && net.queue.length; i++) {
      const { from, to, msg } = net.queue.shift();
      const link = net.links.get(to);
      if (link && !link.closed) link.receive(msg, from);
    }
  };
  return net;
}

const statuses = (link) => link.events.map(([s]) => s);
const last = (link, status) => [...link.events].reverse().find(([s]) => s === status)?.[1];

function connect(net, host, guest) {
  net.meet(host, guest);
  net.pump();
  assert.equal(host.status, 'connected');
  assert.equal(guest.status, 'connected');
}

test('a guest says hello and the host gives it the seat', () => {
  const net = room();
  const host = net.join('H', 'host');
  const guest = net.join('G', 'guest');
  connect(net, host, guest);
  assert.ok(guest.token, 'the guest got a seat token');
  assert.equal(guest.token, host.token);
  assert.deepEqual(last(host, 'connected'), { reconnect: false, resumed: false });
  assert.equal(last(guest, 'connected').token, host.token);
});

test('a hello repeated while playing changes nothing', () => {
  const net = room();
  const host = net.join('H', 'host');
  const guest = net.join('G', 'guest');
  connect(net, host, guest);
  guest.sayHello('H');
  net.pump();
  assert.deepEqual(statuses(host), ['connected']);
  assert.deepEqual(statuses(guest), ['connected']);
});

test('reliable messages lost in a drop arrive once, in order, after the link resumes', () => {
  const net = room();
  const host = net.join('H', 'host');
  const guest = net.join('G', 'guest');
  connect(net, host, guest);
  host.send({ t: 'a', i: 1 });
  net.pump();
  net.drop = true;
  host.send({ t: 'a', i: 2 });
  host.send({ t: 'a', i: 3 });
  net.drop = false;
  host.send({ t: 'a', i: 4 });
  net.pump();
  assert.deepEqual(guest.got.map((m) => m.i), [1], 'held back until 2 and 3 arrive');

  // the connection breaks; both notice, and messages sent meanwhile wait
  host.toAway({});
  guest.toAway({});
  assert.equal(host.send({ t: 'a', i: 5 }), true, 'queued while away');
  assert.equal(guest.send({ t: 'b', i: 1 }), true);
  net.meet(host, guest);
  net.pump();
  assert.deepEqual(last(host, 'connected'), { reconnect: true, resumed: true });
  assert.equal(last(guest, 'connected').resumed, true);
  assert.deepEqual(guest.got.map((m) => m.i), [1, 2, 3, 4, 5]);
  assert.deepEqual(host.got, [{ t: 'b', i: 1 }]);

  // confirmations clear the outboxes
  host.heartbeat();
  guest.heartbeat();
  net.pump();
  assert.equal(host.outbox.length, 0);
  assert.equal(guest.outbox.length, 0);
});

test('unconfirmed messages are sent again after a while', () => {
  const net = room();
  const host = net.join('H', 'host');
  const guest = net.join('G', 'guest');
  connect(net, host, guest);
  net.drop = true;
  host.send({ t: 'a', i: 1 });
  net.drop = false;
  host.resendUnacked(host.outbox[0].at + 100);
  net.pump();
  assert.deepEqual(guest.got, [], 'too early to resend');
  host.resendUnacked(host.outbox[0].at + 60_000);
  net.pump();
  assert.deepEqual(guest.got, [{ t: 'a', i: 1 }]);
});

test("a guest page opened again starts afresh, with its seat back", () => {
  const net = room();
  const host = net.join('H', 'host');
  const guest = net.join('G', 'guest');
  connect(net, host, guest);
  host.send({ t: 'a', i: 1 });
  net.pump();

  // the tab is closed (no bye) and the link opened again: a new page, the stored token
  guest.closed = true;
  host.send({ t: 'a', i: 2 });
  const again = net.join('G2', 'guest', { token: guest.token });
  net.meet(host, again);
  net.pump();
  assert.equal(again.status, 'connected');
  assert.deepEqual(last(host, 'connected'), { reconnect: true, resumed: false });
  assert.equal(last(again, 'connected').resumed, false);
  assert.equal(host.partnerId, 'G2');
  assert.equal(host.token, guest.token, 'same seat');
  assert.deepEqual(again.got, [], 'the old game is not replayed');
  assert.equal(host.outbox.length, 0);
});

test('a host page opened again welcomes its guest back', () => {
  const net = room();
  const host = net.join('H', 'host');
  const guest = net.join('G', 'guest');
  connect(net, host, guest);

  // the host's tab dies; the guest hears nothing for a while
  host.closed = true;
  guest.lastHeardAt -= 4000;
  guest.watch();
  assert.ok(statuses(guest).includes('stalled'));

  const host2 = net.join('H2', 'host', { token: host.token });
  net.meet(host2, guest);
  net.pump();
  assert.equal(host2.status, 'connected');
  assert.equal(guest.partnerId, 'H2');
  assert.deepEqual(last(guest, 'connected'), { reconnect: true, resumed: false, token: host.token });
});

test('a guest playing with a live host ignores a second host', () => {
  const net = room();
  const host = net.join('H', 'host');
  const guest = net.join('G', 'guest');
  connect(net, host, guest);
  const other = net.join('H2', 'host', { token: host.token });
  net.meet(other, guest); // no hello: the guest's host is answering
  other.receive({ t: 'hello', v: 2, role: 'guest', token: host.token, epoch: guest.epoch, rx: 0 }, 'G');
  net.pump();
  assert.equal(guest.partnerId, 'H');
});

test('someone else with the link waits while the seat is in use, then takes it', () => {
  const net = room();
  const host = net.join('H', 'host');
  const guest = net.join('G', 'guest');
  connect(net, host, guest);

  const third = net.join('X', 'guest');
  net.meet(host, third);
  net.pump();
  assert.deepEqual(last(third, 'error'), { reason: 'full' });
  assert.equal(host.partnerId, 'G');

  // the seat's guest goes quiet; the newcomer's next hello takes the seat
  host.lastHeardAt -= 4000;
  third.sayHello('H');
  net.pump();
  assert.equal(third.status, 'connected');
  assert.equal(host.partnerId, 'X');
  assert.notEqual(third.token, guest.token, 'a new seat token');
  assert.deepEqual(last(guest, 'error'), { reason: 'replaced' });
  assert.equal(guest.closed, true);
});

test('a friend takes the seat from a test tab of the host browser', () => {
  const net = room();
  const host = net.join('H', 'host');
  const tab = net.join('T', 'guest', { local: true });
  connect(net, host, tab);
  const friend = net.join('F', 'guest');
  net.meet(host, friend);
  net.pump();
  assert.equal(host.partnerId, 'F');
  assert.equal(friend.status, 'connected');
  assert.deepEqual(last(tab, 'error'), { reason: 'replaced' });
});

test('a page of another protocol version is told so', () => {
  const net = room();
  const host = net.join('H', 'host');
  host.receive({ t: 'hello', v: 1, role: 'guest', token: null }, 'OLD');
  const replies = net.queue.filter((q) => q.to === 'OLD').map((q) => q.msg);
  assert.deepEqual(replies, [
    { t: 'hello', v: 2, role: 'host', token: null },
    { t: 'version', v: 2 },
  ]);
  assert.equal(host.status, 'idle', 'the host keeps waiting');
  assert.ok(statuses(host).includes('notice'));

  const guest = net.join('G', 'guest');
  guest.receive({ t: 'hello', v: 1, role: 'host', token: null }, 'OLDHOST');
  assert.deepEqual(last(guest, 'error'), { reason: 'version' });
  net.queue.length = 0;
  guest.sayHello('OLDHOST');
  assert.equal(net.queue.length, 0, 'stops trying');
});

test('heartbeats measure the round trip and confirm messages', () => {
  const net = room();
  const host = net.join('H', 'host');
  const guest = net.join('G', 'guest');
  connect(net, host, guest);
  host.send({ t: 'a' });
  net.pump();
  guest.heartbeat();
  net.pump();
  assert.equal(host.outbox.length, 0);
  assert.equal(typeof guest.rtt, 'number');
  assert.ok(guest.rtt >= 0);
});

test('game messages never pass for link messages', () => {
  const net = room();
  const host = net.join('H', 'host');
  const guest = net.join('G', 'guest');
  connect(net, host, guest);
  guest.receive({ t: 'r', n: 1, m: { t: 'hello', v: 2 } }, 'H');
  guest.receive({ t: 'x', from: 'not the partner' }, 'Z');
  assert.deepEqual(guest.got, []);
  host.ack(99); // more than was ever sent: ignored
  host.send({ t: 'a' });
  host.ack(99);
  assert.equal(host.outbox.length, 1);
});

test('a guest whose outbox overflowed asks to start afresh', () => {
  const net = room();
  const host = net.join('H', 'host');
  const guest = net.join('G', 'guest');
  connect(net, host, guest);
  host.toAway({});
  guest.toAway({});
  for (let i = 0; i < 1001; i++) guest.send({ t: 'a', i });
  net.meet(host, guest);
  net.pump();
  assert.equal(last(host, 'connected').resumed, false);
  assert.equal(last(guest, 'connected').resumed, false);
  assert.deepEqual(host.got, []);
});

test('seat rule', () => {
  const seat = (o) => ({ token: 'T', partnerId: 'G', partnerLive: true, partnerLocal: false, ...o });
  assert.equal(seatDecision(seat(), { token: 'T' }, 'G2'), 'resume', 'own token, new page');
  assert.equal(seatDecision(seat(), { token: null }, 'G'), 'resume', 'same page');
  assert.equal(seatDecision(seat(), { token: 'other' }, 'X'), 'full');
  assert.equal(seatDecision(seat({ partnerLive: false }), { token: null }, 'X'), 'take');
  assert.equal(seatDecision(seat({ partnerId: null }), { token: null }, 'X'), 'take');
  assert.equal(seatDecision(seat({ partnerId: null, token: null }), { token: 'T' }, 'X'), 'take');
  assert.equal(seatDecision(seat({ partnerLocal: true }), { token: null }, 'X'), 'take', 'a test tab yields');
  assert.equal(seatDecision(seat({ partnerLocal: true }), { token: null, local: true }, 'X'), 'full');
});

test('strict NAT shows as one address with several ports', () => {
  const c = (ip, port, extra = 'network-id 1 network-cost 10') =>
    `a=candidate:1 1 udp 1677729535 ${ip} ${port} typ srflx raddr 0.0.0.0 rport 0 generation 0 ufrag x ${extra}`;
  const host = 'a=candidate:2 1 udp 2113937151 abc.local 50000 typ host generation 0 ufrag x network-cost 999';
  assert.equal(strictNatFromSdp(`v=0\r\n${host}\r\n`), null, 'no public address seen');
  assert.equal(strictNatFromSdp([host, c('203.0.113.5', 40000)].join('\r\n')), false);
  assert.equal(strictNatFromSdp([c('203.0.113.5', 40000), c('203.0.113.5', 40000)].join('\r\n')), false);
  assert.equal(strictNatFromSdp([c('203.0.113.5', 40000), c('203.0.113.5', 40007)].join('\r\n')), true);
  assert.equal(
    strictNatFromSdp([c('203.0.113.5', 40000), c('2001:db8::1', 40007, 'network-id 2 network-cost 10')].join('\n')),
    false,
    'IPv4 and IPv6 are separate',
  );
  assert.equal(
    strictNatFromSdp([c('203.0.113.5', 40000, 'network-id 1'), c('203.0.113.5', 40009, 'network-id 3')].join('\n')),
    false,
    'separate networks',
  );
  assert.equal(strictNatFromSdp('candidate:1 2 udp 1 203.0.113.5 40001 typ srflx\ncandidate:1 1 udp 1 203.0.113.5 40000 typ srflx'), false, 'RTCP component ignored');
});
