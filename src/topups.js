import { normalizeBdMobile } from './msisdn.js';

export const WALLETS = new Set(['bkash', 'nagad', 'upay']);
const isAmount = (n) => Number.isSafeInteger(n) && n > 0;

// Volatile single-process store for illustration only. In production, persist
// the top-up BEFORE redirecting the customer to the wallet, and enforce unique
// top-up and provider references in the database.
export class DemoTopupBook {
  constructor() {
    this.topups = new Map();       // topupRef -> top-up
    this.providerRefs = new Set(); // provider payment references already used
    this.coins = new Map();        // userId -> coin balance
    this.reviews = [];
    this.seq = 0;
  }

  coinBalance(userId) {
    return this.coins.get(userId) ?? 0;
  }

  // 1. Create and store the order first. Amounts are whole BDT here; use the
  //    unit your approved integration documentation specifies.
  createTopup({ userId, wallet, msisdn, amountBdt, coins, now, ttlMs }) {
    if (!WALLETS.has(wallet)) throw new Error('Unsupported wallet');
    if (!isAmount(amountBdt) || !isAmount(coins)) throw new Error('Invalid amount');
    const phone = normalizeBdMobile(msisdn);
    if (!phone) throw new Error('Invalid Bangladeshi mobile number');
    const topupRef = `DEMO-TOP-${++this.seq}`;
    const t = { topupRef, userId, wallet, msisdn: phone, amountBdt, coins,
      status: 'pending', createdAt: now, expiresAt: now + ttlMs, providerRef: null };
    this.topups.set(topupRef, t);
    return { ...t };
  }

  // 2. The app's own countdown ran out. The customer may still be reading an
  //    OTP from SMS or approving in the wallet app, so this only means
  //    "stop waiting on screen", not "the payment cannot succeed".
  expireOnScreen(topupRef, now) {
    const t = this.topups.get(topupRef);
    if (t && t.status === 'pending' && now >= t.expiresAt) t.status = 'expired_on_screen';
    return t ? t.status : null;
  }

  // 3. Deliver coins only from a verified callback or status-query result.
  //    `event.verified === true` is a fictional boundary: real handlers must
  //    authenticate each notification as the approved documentation says.
  applyResult(event) {
    if (!event || event.verified !== true) throw new Error('Unverified event');
    const t = this.topups.get(event.topupRef);
    if (!t) return this.hold(event, 'unknown_reference');
    if (t.status === 'delivered') return { status: 'duplicate' };
    if (event.status === 'demo_failed') {
      if (t.status === 'pending' || t.status === 'expired_on_screen') t.status = 'failed';
      return { status: t.status === 'failed' ? 'failed' : 'ignored' };
    }
    if (event.status !== 'demo_paid') return { status: 'ignored' };
    if (typeof event.providerRef !== 'string' || event.providerRef === '') return this.hold(event, 'missing_provider_ref');
    if (this.providerRefs.has(event.providerRef)) return this.hold(event, 'provider_ref_reused');
    if (event.amountBdt !== t.amountBdt) return this.hold(event, 'amount_mismatch');
    if (event.wallet !== t.wallet) return this.hold(event, 'wallet_mismatch');
    if (t.status === 'failed') return this.hold(event, 'paid_after_failed');
    // Paid after the on-screen countdown: the money arrived, so deliver.
    // In production: one transaction, UPDATE ... WHERE status IN (...).
    const late = t.status === 'expired_on_screen';
    t.status = 'delivered';
    t.providerRef = event.providerRef;
    this.providerRefs.add(event.providerRef);
    this.coins.set(t.userId, this.coinBalance(t.userId) + t.coins);
    return { status: 'delivered', late };
  }

  // 4. Callbacks can be late or lost. Query every unfinished top-up by its
  //    own reference and feed the answer through the same path.
  async reconcile(queryStatus) {
    const out = [];
    for (const t of this.topups.values()) {
      if (t.status !== 'pending' && t.status !== 'expired_on_screen') continue;
      const result = await queryStatus(t.topupRef);
      if (!result) continue;
      // Apply an answer only to the order that was asked about.
      if (result.topupRef !== t.topupRef) {
        out.push({ topupRef: t.topupRef, ...this.hold(result, 'query_ref_mismatch') });
        continue;
      }
      out.push({ topupRef: t.topupRef, ...this.applyResult(result) });
    }
    return out;
  }

  hold(event, reason) {
    this.reviews.push({ reason, event });
    return { status: 'needs_review', reason };
  }
}
