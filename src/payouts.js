import { normalizeBdMobile } from './msisdn.js';
import { WALLETS } from './topups.js';

const isAmount = (n) => Number.isSafeInteger(n) && n > 0;

// Host, creator or seller earnings paid to bKash, Nagad or Upay.
// Volatile single-process store for illustration only.
export class DemoWalletPayouts {
  constructor() {
    this.hosts = new Map();   // hostId -> { wallet, msisdn, balance }
    this.payouts = new Map(); // payoutRef -> payout
    this.seq = 0;
  }

  addHost(hostId, { wallet, msisdn, balance }) {
    const phone = normalizeBdMobile(msisdn);
    if (!WALLETS.has(wallet) || !phone) throw new Error('Invalid payout destination');
    this.hosts.set(hostId, { wallet, msisdn: phone, balance });
  }

  balance(hostId) {
    return this.hosts.get(hostId).balance;
  }

  // 1. Reserve the balance and store the payout before calling the provider.
  request(hostId, amountBdt) {
    const h = this.hosts.get(hostId);
    if (!h) throw new Error('Unknown host');
    if (!isAmount(amountBdt)) throw new Error('Invalid amount');
    if (amountBdt > h.balance) return { status: 'rejected', reason: 'insufficient_balance' };
    h.balance -= amountBdt;
    const payoutRef = `DEMO-PO-${++this.seq}`;
    this.payouts.set(payoutRef, { payoutRef, hostId, wallet: h.wallet,
      msisdn: h.msisdn, amountBdt, status: 'reserved' });
    return { status: 'reserved', payoutRef };
  }

  // 2. Send with the payout reference as the idempotency key. On a timeout,
  //    query the same reference instead of sending a new payout.
  async send(payoutRef, provider) {
    const p = this.payouts.get(payoutRef);
    if (!p || p.status !== 'reserved') return { status: p ? p.status : 'unknown' };
    p.status = 'sent';
    try {
      await provider.createPayout({ merchantRef: p.payoutRef, wallet: p.wallet,
        msisdn: p.msisdn, amountBdt: p.amountBdt });
      return { status: 'sent' };
    } catch (err) {
      if (err.code !== 'TIMEOUT') {
        // The request may or may not have reached the provider. Keep the
        // balance reserved and have a person check the reference first.
        p.status = 'unknown_outcome';
        throw err;
      }
      const found = await provider.getPayout(p.payoutRef);
      if (!found) {
        // Never resend automatically: a person approves any replacement.
        p.status = 'retry_needs_approval';
        return { status: 'retry_needs_approval' };
      }
      return { status: 'sent', confirmedByQuery: true };
    }
  }

  // 3. Final status from a verified callback or status query.
  //    `event.verified === true` is the same fictional boundary as top-ups.
  applyFinal(event) {
    if (!event || event.verified !== true) throw new Error('Unverified event');
    const p = this.payouts.get(event.payoutRef);
    if (!p) return { status: 'unknown' };
    if (p.status === 'paid' || p.status === 'failed') return { status: 'duplicate' };
    // A payout that was never sent cannot have a final result.
    if (p.status === 'reserved') return { status: 'ignored', reason: 'not_sent' };
    if (event.status === 'demo_paid') p.status = 'paid';
    else if (event.status === 'demo_failed') {
      p.status = 'failed';
      this.hosts.get(p.hostId).balance += p.amountBdt; // release the reservation
    } else return { status: 'ignored' };
    return { status: p.status };
  }
}
