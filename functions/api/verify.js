import { readKey, isPaidPro, json } from '../../lib/license.js';

export async function onRequestPost({ request, env }) {
  const { key } = await request.json().catch(() => ({}));
  const sessionId = await readKey(env.LICENSE_SECRET, key || '');
  const valid = Boolean(sessionId) && (await isPaidPro(env, sessionId));
  return json({ valid });
}
