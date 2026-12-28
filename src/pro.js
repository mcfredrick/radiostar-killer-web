// Pro unlock. Sold with a Stripe Payment Link (Managed Payments, so Stripe is
// the seller and handles sales tax). After payment Stripe sends the buyer back
// with ?session_id=..., and /api/claim (a Cloudflare Pages Function) turns a
// paid session into a Pro key. /api/verify rechecks a key, so refunds lose Pro.
//   VITE_PRO_CHECKOUT_URL  the Stripe Payment Link for the Pro product

const CHECKOUT_URL = import.meta.env.VITE_PRO_CHECKOUT_URL || '';
const STORE_KEY = 'rsk_pro';
const RECHECK_MS = 7 * 24 * 3600 * 1000;

export const PRO_PRICE = '$39 one-time';
export const proConfigured = () => Boolean(CHECKOUT_URL);

export function track(event, props) {
  try { window.plausible?.(event, props ? { props } : undefined); } catch { /* analytics never breaks the app */ }
}

function saved() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch { return null; }
}

function store(key) {
  localStorage.setItem(STORE_KEY, JSON.stringify({ key, checkedAt: Date.now() }));
}

/** True if a key was accepted before. A network failure on a recheck keeps Pro on. */
export function isPro() {
  return Boolean(saved()?.key);
}

export function savedKey() {
  return saved()?.key || '';
}

async function post(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (res.status >= 500) throw new Error(`Pro check failed (${res.status})`);
  return res.json();
}

export async function validateKey(key) {
  return (await post('/api/verify', { key: key.trim() })).valid === true;
}

export async function activate(key) {
  const ok = await validateKey(key);
  if (ok) store(key.trim());
  return ok;
}

/** After checkout, Stripe sends the buyer back with ?session_id=. Returns the new key, or ''. */
export async function claimFromUrl() {
  const url = new URL(location.href);
  const sessionId = url.searchParams.get('session_id');
  if (!sessionId) return '';
  const { key } = await post('/api/claim', { session_id: sessionId });
  if (!key) throw new Error('not paid yet');
  store(key);
  url.searchParams.delete('session_id');
  history.replaceState(null, '', url);
  track('pro_purchased');
  return key;
}

/** Recheck a stored key weekly; drop it only if the server says it's no longer valid. */
export async function recheck() {
  const s = saved();
  if (!s?.key || Date.now() - (s.checkedAt || 0) < RECHECK_MS) return;
  try {
    if (await validateKey(s.key)) store(s.key);
    else localStorage.removeItem(STORE_KEY);
  } catch { /* offline: keep Pro */ }
}

export function openCheckout(from) {
  track('pro_clicked', { from });
  if (CHECKOUT_URL) window.location.href = CHECKOUT_URL;
}

// Output formats. Widescreen 1080p stays free, as it is today.
export const FORMATS = {
  wide: { label: 'Widescreen 1080p (YouTube)', resolution: [1920, 1080], pro: false },
  vertical: { label: 'Vertical 9:16 (Shorts, Reels, TikTok)', resolution: [1080, 1920], pro: true },
  square: { label: 'Square 1:1 (Instagram feed)', resolution: [1080, 1080], pro: true },
  uhd: { label: '4K widescreen', resolution: [3840, 2160], pro: true },
};
