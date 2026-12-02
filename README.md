Illustrative only - not the PAYJN API specification; use your approved integration documentation

bKash, Nagad and Upay top-ups and wallet payouts for apps and games serving Bangladesh: normalise mobile numbers, deliver coins once even when the customer approves after your countdown, and pay host earnings to wallets without paying twice. Illustrative patterns; production needs durable, atomic storage.

# Illustrative bKash, Nagad and Upay top-ups and payouts

Educational examples published by PAYJN for teams that integrate Bangladeshi
mobile wallets into a website, app or game. Every field name, status, endpoint
and provider identifier in this repository is fictional. No real credentials,
network requests, customer records or wallet partnership information are
included.

## Problem background

A customer in Bangladesh buys coins or credits with bKash, Nagad or Upay, and
your app later pays hosts, creators or sellers to the same wallets. Most
incidents in this flow are not about the wallet itself:

- the mobile number was typed as `+880 1712-345678` and failed a naive check;
- the app's countdown ended while the customer was still reading the OTP from
  SMS, so the order was abandoned and the paid customer got nothing;
- a callback was retried, or arrived together with a status query, and the
  coins were delivered twice;
- a payout request timed out, was sent again, and the host was paid twice.

```mermaid
sequenceDiagram
    participant C as Customer
    participant A as App backend
    participant P as Payment provider (fictional)
    C->>A: Buy 5,000 coins for BDT 500 with bKash
    A->>A: createTopup (normalise number, store reference first)
    A-->>C: Redirect to wallet approval
    Note over C: Reads OTP from SMS, approves in wallet
    A->>A: expireOnScreen (stop waiting, keep the order open)
    P->>A: Verified callback, late or repeated
    A->>A: applyResult: deliver once, hold mismatches
    A->>P: reconcile: query unfinished top-ups by reference
    A->>A: request payout to host's Nagad (reserve balance)
    A->>P: createPayout (merchantRef = payout reference)
    P--xA: Timeout
    A->>P: getPayout (same reference) -> do not resend
```

## How to run

Requires Node.js 18+; no third-party dependencies and no installation step.

```sh
node --test
```

## Decision table

| Situation | Decision |
| --- | --- |
| Number typed as `+880 1712-345678`, `8801712345678` or `01712 345678` | Store `01712345678`; reject anything that is not 11 digits starting `013`-`019`. |
| Customer picks a wallet | Ask them; never guess the wallet from the operator prefix. |
| Verified paid callback matches a pending top-up | Deliver once and record the provider reference. |
| Same callback again, or callback plus status query | `duplicate`; never deliver again. |
| Paid after the app's own countdown ended | Deliver, flagged `late`; the money arrived. |
| Callback never arrives | `reconcile` queries the same reference and uses the same path. |
| Paid amount or wallet differs from the order | `needs_review`: `amount_mismatch` / `wallet_mismatch`. |
| Paid result without a provider reference | `needs_review`: `missing_provider_ref`. |
| Status answer names a different top-up | `needs_review`: `query_ref_mismatch`. |
| Provider reference already used | `needs_review`: `provider_ref_reused`. |
| Paid result after a failed result | `needs_review`: `paid_after_failed`. |
| Payout larger than the available balance | `rejected`: `insufficient_balance`. |
| Payout request times out | Query the same reference; if it exists, wait for the final status. |
| Query says the payout does not exist | `retry_needs_approval`; a person approves any replacement. |
| Payout fails with an error other than a timeout | `unknown_outcome`; keep the balance reserved and check the reference by hand. |
| Final status for a payout that was never sent | Ignore it (`not_sent`). |
| Final payout status is failure | Release the reserved balance. |

## Tests

`test/wallets.test.js` covers fourteen cases, including:

1. Mobile numbers in common shapes normalise to `01XXXXXXXXX`.
2. The same paid callback three times delivers coins once.
3. A payment approved after the on-screen countdown is still delivered.
4. A lost callback is recovered by a status query.
5. Wrong amount, wrong wallet or a reused provider reference is held.
6. A paid result after a failure goes to review.
7. An unverified event is refused.
8. A payout timeout is resolved by querying the same reference.
9. A payout the provider never received waits for approval.
10. Balance is reserved, released on failure and never overdrawn.

## Bangladesh-specific notes

- Offer all three wallets. Customers often hold one wallet only, and the wallet
  is not tied to their mobile operator.
- The OTP or PIN step may happen by SMS or inside the wallet app. Give the
  customer time, and keep checking the order after your screen stops waiting.
- Write checkout instructions in Bangla and English.
- Wallet payments are local BDT transactions. How funds are settled to an
  international merchant is a separate agreement with the provider.

## Persistence

**The Maps are volatile and safe only within one process lifetime.** In
production, persist each top-up before redirecting the customer, enforce
unique top-up, provider and payout references in the database, and change coin
and earnings balances inside transactions. Reconcile top-ups, payouts and fees
against the provider's daily report.

## Compliance note

Mobile financial services in Bangladesh are supervised by Bangladesh Bank
under the [Mobile Financial Services Regulations 2022](https://www.bb.org.bd/aboutus/regulationguideline/psd/mfs_regulations_2022.pdf).
The wallets do not all hold the same type of licence (Nagad, for example, has
operated under an interim licence), so check the current position with
Bangladesh Bank rather than relying on this summary.
This code does not replace merchant onboarding, product review or the
requirements in your approved integration documentation.

## Further reading

These links provide context; they do not define this fictional protocol.

- [Accept bKash, Nagad and Upay payments as an overseas business](https://www.payjn.com/guides/bangladesh-bkash-nagad-payments-overseas-business/)
- [How to integrate bKash and Nagad payments in a website](https://www.payjn.com/guides/bangladesh-bkash-nagad-api-integration/)
- [Bangladesh payment gateway for international businesses](https://www.payjn.com/markets/bangladesh/)
- [Which provider can integrate bKash and Nagad APIs for overseas businesses?](https://www.payjn.com/help/bkash-nagad-api-provider/)
- [Companion article: accepting bKash, Nagad and Upay from outside Bangladesh](https://dev.to/jaysononlyone/accepting-bkash-nagad-and-upay-from-outside-bangladesh-an-engineering-checklist-173i)

## License

MIT - copyright PAYJN. See [LICENSE](LICENSE).
