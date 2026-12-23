# Wallet design and failure recovery

The browser sends one key per purchase intent. Express validates the plan and resolves the wallet. PostgreSQL owns the durable purchase state, balance and ledger. A separate table stands in for an external provider. No external purchase is made.

```mermaid
stateDiagram-v2
    [*] --> Pending: Reserve key and commit debit
    Pending --> Pending: No definitive result
    Pending --> Completed: Provider confirms delivery
    Pending --> Refunded: Provider confirms failure
    Refunded --> [*]
    Completed --> [*]
```

## Why a unique constraint?

An application check followed by an insert leaves a gap where another request can pass the same check. Here the first committed insert wins. A competing insert waits on the unique index. Under READ COMMITTED, a subsequent query can see the committed purchase. The alternative of holding a wallet lock across a provider call would also block unrelated purchases during outages.

| Failure | Expected behavior | Verification |
| --- | --- | --- |
| Reply lost after commit | Retry the same key and payload to read the existing ID | Concurrent duplicate test |
| Same key, different recipient or plan | Reject the request with HTTP 409 | Changed payload test |
| Two different purchases compete for the last funds | Debit only if the locked balance covers the amount | Overdraft test |
| Ledger insert fails | Roll back the purchase and balance update | Injected constraint failure |
| Provider times out | Leave the purchase pending until a definite result arrives | Pending and success test |
| Multiple workers process failure | Lock the purchase, recheck status and refund once | Concurrent refund test |
| Another account guesses the reference | Deny lookup and simulated provider updates | Account isolation test |

## Operational checks

1. Inspect the wallet's pending count and oldest pending age with GET /metrics. A high age is a signal to check provider availability. Never infer failure from age alone.
2. Identify the original purchase ID. In this simulator the UUID is also the provider reference. A status lookup does not resubmit the purchase.
3. Verify the final balance against the sum of ledger entries and the fixed opening balance. A difference can indicate an incomplete write outside the normal transaction. Matching totals cannot detect equal and opposite errors.
4. Inspect event logs by ID. Application events omit phone numbers and access keys. Database and infrastructure logs require their own controls.

## Remaining work

A real provider would require authenticated status lookups, durable submission records and a bounded retry process. The simulator permits the wallet user to select a provider outcome for testing. Disable that endpoint before any external integration. Real clients also need to persist intent keys across page reloads. The demo generates a fresh key for each click.
