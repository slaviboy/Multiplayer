// TURN relays for players whose networks can't connect directly.
//
// Online games connect the two browsers directly (WebRTC). Each browser learns its
// public address from a STUN server, which is free and already built in. Some
// networks, often mobile data and some office or school Wi-Fi, give every
// destination a different address, and then no direct connection is possible. A
// TURN server relays the (still encrypted) game data for those players, and only
// for them: everyone else keeps connecting directly.
//
// There is none yet; the games say when a network blocks the connection. To add
// one, list it here in the RTCIceServer format, for example:
//
//   export const TURN_SERVERS = [
//     {
//       urls: ['turn:turn.example.com:3478', 'turn:turn.example.com:443?transport=tcp'],
//       username: '...',
//       credential: '...',
//     },
//   ];
//
// Free TURN tiers need an account (Metered, ExpressTURN, Cloudflare), or you can
// run coturn on a small server. This is a static site, so whatever is listed here is
// public: use credentials made for browsers, with a usage limit.
export const TURN_SERVERS = [];
