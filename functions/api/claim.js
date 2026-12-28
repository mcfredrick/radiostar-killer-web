import { makeKey, isPaidPro, json } from '../../lib/license.js';

// Called from the page Stripe redirects to after payment (?session_id=...).
export async function onRequestPost({ request, env }) {
  const { session_id: sessionId } = await request.json().catch(() => ({}));
  if (!(await isPaidPro(env, String(sessionId || '')))) return json({ error: 'not_paid' }, 402);
  return json({ key: await makeKey(env.LICENSE_SECRET, sessionId) });
}
