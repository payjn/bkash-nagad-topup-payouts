import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBdMobile } from '../src/msisdn.js';
import { DemoTopupBook } from '../src/topups.js';
import { DemoWalletPayouts } from '../src/payouts.js';

function setupTopup() {
  const b = new DemoTopupBook();
  const t = b.createTopup({ userId: 'u1', wallet: 'bkash', msisdn: '+880 1712-345678',
    amountBdt: 500, coins: 5000, now: 0, ttlMs: 120_000 });
  const paid = { verified: true, status: 'demo_paid', topupRef: t.topupRef,
    providerRef: 'P-1', amountBdt: 500, wallet: 'bkash' };
  return { b, t, paid };
}

test('1. mobile numbers in common shapes normalise to 01XXXXXXXXX', () => {
  assert.equal(normalizeBdMobile('+880 1712-345678'), '01712345678');
  assert.equal(normalizeBdMobile('8801912345678'), '01912345678');
  assert.equal(normalizeBdMobile('01312 345678'), '01312345678');
  assert.equal(normalizeBdMobile('01212345678'), null); // third digit must be 3-9
  assert.equal(normalizeBdMobile('0171234567'), null);  // 10 digits
  assert.equal(normalizeBdMobile('+91 9876543210'), null);
});

test('2. the same paid callback three times delivers coins once', () => {
  const { b, paid } = setupTopup();
  assert.equal(b.applyResult(paid).status, 'delivered');
  assert.equal(b.applyResult(paid).status, 'duplicate');
  assert.equal(b.applyResult({ ...paid }).status, 'duplicate');
  assert.equal(b.coinBalance('u1'), 5000);
});

test('3. payment approved after the on-screen countdown is still delivered', () => {
  const { b, t, paid } = setupTopup();
  assert.equal(b.expireOnScreen(t.topupRef, 130_000), 'expired_on_screen');
  const r = b.applyResult(paid);
  assert.deepEqual(r, { status: 'delivered', late: true });
  assert.equal(b.coinBalance('u1'), 5000);
});

test('4. a lost callback is recovered by a status query', async () => {
  const { b, paid } = setupTopup();
  const out = await b.reconcile(async () => paid);
  assert.equal(out[0].status, 'delivered');
  assert.equal(b.coinBalance('u1'), 5000);
  assert.deepEqual(await b.reconcile(async () => paid), []); // nothing left to check
});

test('5. wrong amount, wrong wallet or reused provider reference is held', () => {
  const { b, paid } = setupTopup();
  assert.equal(b.applyResult({ ...paid, amountBdt: 499 }).reason, 'amount_mismatch');
  assert.equal(b.applyResult({ ...paid, wallet: 'nagad' }).reason, 'wallet_mismatch');
  b.applyResult(paid);
  const t2 = b.createTopup({ userId: 'u1', wallet: 'bkash', msisdn: '01712345678',
    amountBdt: 500, coins: 5000, now: 0, ttlMs: 120_000 });
  assert.equal(b.applyResult({ ...paid, topupRef: t2.topupRef }).reason, 'provider_ref_reused');
  assert.equal(b.coinBalance('u1'), 5000);
});

test('6. a paid result after a failure goes to review, not straight to delivery', () => {
  const { b, paid } = setupTopup();
  assert.equal(b.applyResult({ ...paid, status: 'demo_failed' }).status, 'failed');
  assert.equal(b.applyResult(paid).reason, 'paid_after_failed');
  assert.equal(b.coinBalance('u1'), 0);
});

test('7. an unverified event is refused', () => {
  const { b, paid } = setupTopup();
  assert.throws(() => b.applyResult({ ...paid, verified: false }), /Unverified/);
});

function setupPayout() {
  const p = new DemoWalletPayouts();
  p.addHost('h1', { wallet: 'nagad', msisdn: '01812345678', balance: 3000 });
  return p;
}

test('8. a payout timeout is resolved by querying the same reference', async () => {
  const p = setupPayout();
  const { payoutRef } = p.request('h1', 2000);
  let creates = 0;
  const provider = {
    async createPayout() { creates++; const e = new Error('timeout'); e.code = 'TIMEOUT'; throw e; },
    async getPayout(ref) { return ref === payoutRef ? { status: 'processing' } : null; }
  };
  const r = await p.send(payoutRef, provider);
  assert.deepEqual(r, { status: 'sent', confirmedByQuery: true });
  assert.equal((await p.send(payoutRef, provider)).status, 'sent'); // no second create
  assert.equal(creates, 1);
});

test('9. a payout the provider never received waits for approval', async () => {
  const p = setupPayout();
  const { payoutRef } = p.request('h1', 1000);
  const provider = {
    async createPayout() { const e = new Error('timeout'); e.code = 'TIMEOUT'; throw e; },
    async getPayout() { return null; }
  };
  assert.equal((await p.send(payoutRef, provider)).status, 'retry_needs_approval');
});

const okProvider = { async createPayout() {}, async getPayout() { return null; } };

test('10. balance is reserved, released on failure and never overdrawn', async () => {
  const p = setupPayout();
  const a = p.request('h1', 3000);
  assert.equal(p.request('h1', 1).reason, 'insufficient_balance');
  await p.send(a.payoutRef, okProvider);
  const failed = { verified: true, payoutRef: a.payoutRef, status: 'demo_failed' };
  assert.equal(p.applyFinal(failed).status, 'failed');
  assert.equal(p.balance('h1'), 3000);
  assert.equal(p.applyFinal(failed).status, 'duplicate');
  assert.equal(p.balance('h1'), 3000);
});

test('11. a status answer for a different top-up is held, not applied', async () => {
  const { b, paid } = setupTopup();
  const other = b.createTopup({ userId: 'u2', wallet: 'bkash', msisdn: '01712345679',
    amountBdt: 500, coins: 5000, now: 0, ttlMs: 120_000 });
  // Asked about the first order, the (buggy) answer names the second one.
  const out = await b.reconcile(async (ref) =>
    ref === paid.topupRef ? { ...paid, topupRef: other.topupRef } : null);
  assert.equal(out[0].reason, 'query_ref_mismatch');
  assert.equal(b.coinBalance('u1') + b.coinBalance('u2'), 0);
});

test('12. a paid result without a provider reference is held', () => {
  const { b, paid } = setupTopup();
  const { providerRef, ...noRef } = paid;
  assert.equal(b.applyResult(noRef).reason, 'missing_provider_ref');
  assert.equal(b.coinBalance('u1'), 0);
});

test('13. payout final status needs a verified event and a sent payout', async () => {
  const p = setupPayout();
  const { payoutRef } = p.request('h1', 1000);
  assert.throws(() => p.applyFinal({ verified: false, payoutRef, status: 'demo_paid' }), /Unverified/);
  assert.equal(p.applyFinal({ verified: true, payoutRef, status: 'demo_paid' }).reason, 'not_sent');
  await p.send(payoutRef, okProvider);
  assert.equal(p.applyFinal({ verified: true, payoutRef, status: 'demo_paid' }).status, 'paid');
});

test('14. a non-timeout error leaves the payout reserved for a manual check', async () => {
  const p = setupPayout();
  const { payoutRef } = p.request('h1', 1000);
  const provider = { async createPayout() { throw new Error('network reset'); }, async getPayout() { return null; } };
  await assert.rejects(p.send(payoutRef, provider), /network reset/);
  assert.equal(p.payouts.get(payoutRef).status, 'unknown_outcome');
  assert.equal(p.balance('h1'), 2000);
  assert.equal((await p.send(payoutRef, okProvider)).status, 'unknown_outcome'); // no automatic resend
});
