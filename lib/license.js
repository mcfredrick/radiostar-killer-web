// A Pro key is the Stripe Checkout Session id plus an HMAC of it, so the
// server can recheck a key with no database.
const PREFIX = 'RSK-';
const enc = new TextEncoder();

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data))).slice(0, 16);
}

export async function makeKey(secret, sessionId) {
  return `${PREFIX}${b64url(enc.encode(sessionId))}.${b64url(await hmac(secret, sessionId))}`;
}

/** Returns the session id if the key is genuine, else null. */
export async function readKey(secret, key) {
  const m = /^RSK-([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(key).trim());
  if (!m) return null;
  let sessionId;
  try { sessionId = new TextDecoder().decode(fromB64url(m[1])); } catch { return null; }
  const expected = b64url(await hmac(secret, sessionId));
  if (expected.length !== m[2].length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ m[2].charCodeAt(i);
  return diff === 0 ? sessionId : null;
}

/** Fetches the Checkout Session and says whether it is a paid, unrefunded Pro purchase. */
export async function isPaidPro(env, sessionId) {
  if (!/^cs_(live|test)_[A-Za-z0-9]+$/.test(sessionId)) return false;
  const url = `https://api.stripe.com/v1/checkout/sessions/${sessionId}?expand[]=payment_intent.latest_charge`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${env.STRIPE_KEY}` } });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`Stripe returned ${res.status}`);
  const s = await res.json();
  if (s.status !== 'complete' || s.payment_status !== 'paid') return false;
  if (s.payment_link !== env.STRIPE_PAYMENT_LINK_ID) return false;
  const charge = s.payment_intent?.latest_charge;
  return !(charge && charge.refunded);
}

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
