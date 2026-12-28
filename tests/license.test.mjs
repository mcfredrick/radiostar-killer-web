import test from 'node:test';
import assert from 'node:assert/strict';
import { makeKey, readKey } from '../lib/license.js';

const id = 'cs_live_a1B2c3D4e5F6g7H8';

test('a key made with the secret reads back to its session', async () => {
  assert.equal(await readKey('s3cret', await makeKey('s3cret', id)), id);
});

for (const [name, mangle] of [
  ['another secret', async () => makeKey('other', id)],
  ['an edited session', async () => (await makeKey('s3cret', id)).replace(/^RSK-./, 'RSK-x')],
  ['an edited signature', async () => (await makeKey('s3cret', id)).slice(0, -2) + 'AA'],
  ['junk', async () => 'not a key'],
]) {
  test(`rejects a key from ${name}`, async () => {
    assert.equal(await readKey('s3cret', await mangle()), null);
  });
}

import { isPaidPro } from '../lib/license.js';

const env = { STRIPE_KEY: 'rk_test_x', STRIPE_PAYMENT_LINK_ID: 'plink_pro' };
const paid = { status: 'complete', payment_status: 'paid', payment_link: 'plink_pro', payment_intent: { latest_charge: { refunded: false } } };

for (const [name, session, expected] of [
  ['a paid Pro purchase', paid, true],
  ['an unpaid session', { ...paid, payment_status: 'unpaid' }, false],
  ['a purchase from another payment link', { ...paid, payment_link: 'plink_other' }, false],
  ['a fully refunded purchase', { ...paid, payment_intent: { latest_charge: { refunded: true } } }, false],
]) {
  test(`isPaidPro: ${name}`, async () => {
    globalThis.fetch = async () => new Response(JSON.stringify(session), { status: 200 });
    assert.equal(await isPaidPro(env, id), expected);
  });
}
