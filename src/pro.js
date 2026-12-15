// Pro unlock. No server: keys are sold and checked by Polar
// (https://polar.sh), whose public license-key check needs no secret and is
// meant for client apps. Both settings come from build-time env vars so the
// page works (with Pro locked) before the store exists.
//   VITE_PRO_CHECKOUT_URL  Polar checkout link for the Pro product
//   VITE_POLAR_ORG_ID      Polar organization id (a public UUID)

const CHECKOUT_URL = import.meta.env.VITE_PRO_CHECKOUT_URL || '';
const ORG_ID = import.meta.env.VITE_POLAR_ORG_ID || '';
const VALIDATE_URL = 'https://api.polar.sh/v1/customer-portal/license-keys/validate';
const STORE_KEY = 'rsk_pro';
const RECHECK_MS = 7 * 24 * 3600 * 1000;

export const PRO_PRICE = '$39 one-time';
export const proConfigured = () => Boolean(CHECKOUT_URL && ORG_ID);

export function track(event, props) {
  try { window.plausible?.(event, props ? { props } : undefined); } catch { /* analytics never breaks the app */ }
}

function saved() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch { return null; }
}

/** True if a key was accepted before. A network failure on a recheck keeps Pro on. */
export function isPro() {
  return Boolean(saved()?.key);
}

export async function validateKey(key) {
  const res = await fetch(VALIDATE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ key: key.trim(), organization_id: ORG_ID }),
  });
  if (res.status === 404 || res.status === 422) return false;
  if (!res.ok) throw new Error(`License check failed (${res.status})`);
  const data = await res.json();
  return data.status === 'granted';
}

export async function activate(key) {
  if (!proConfigured()) throw new Error('Pro is not on sale yet.');
  const ok = await validateKey(key);
  if (ok) {
    localStorage.setItem(STORE_KEY, JSON.stringify({ key: key.trim(), checkedAt: Date.now() }));
    track('pro_purchased');
  }
  return ok;
}

/** Recheck a stored key weekly; drop it only if Polar says it's no longer valid. */
export async function recheck() {
  const s = saved();
  if (!s?.key || !proConfigured() || Date.now() - (s.checkedAt || 0) < RECHECK_MS) return;
  try {
    const ok = await validateKey(s.key);
    if (ok) localStorage.setItem(STORE_KEY, JSON.stringify({ ...s, checkedAt: Date.now() }));
    else localStorage.removeItem(STORE_KEY);
  } catch { /* offline: keep Pro */ }
}

export function openCheckout(from) {
  track('pro_clicked', { from });
  if (CHECKOUT_URL) window.open(CHECKOUT_URL, '_blank', 'noopener');
}

// Output formats. Widescreen 1080p stays free, as it is today.
export const FORMATS = {
  wide: { label: 'Widescreen 1080p (YouTube)', resolution: [1920, 1080], pro: false },
  vertical: { label: 'Vertical 9:16 (Shorts, Reels, TikTok)', resolution: [1080, 1920], pro: true },
  square: { label: 'Square 1:1 (Instagram feed)', resolution: [1080, 1080], pro: true },
  uhd: { label: '4K widescreen', resolution: [3840, 2160], pro: true },
};
