# Relay Wallet

[![Wallet verification](https://github.com/enginekabir/relay-wallet/actions/workflows/verify.yml/badge.svg)](https://github.com/enginekabir/relay-wallet/actions/workflows/verify.yml)

Relay Wallet is a local simulator for buying mobile data with a prepaid wallet. Try sending the same purchase 20 times, then check the balance. You should see a single debit. If the provider times out, the purchase stays pending until a status check confirms success or failure.

The app uses Node.js, Express and PostgreSQL. It uses fictional data plans and simulated provider responses. No money moves and no mobile data is delivered.

![Relay Wallet showing a pending order, a completed purchase and a refund](docs/dashboard.png)

## Run the demo

**Browser option** · [Open in GitHub Codespaces](https://codespaces.new/enginekabir/relay-wallet). Create a workspace if you have Codespaces available. When setup finishes, open port 3400 from the Ports panel. Keep the port private. Stop the workspace after the demo to limit usage. The configuration starts the app and PostgreSQL together.

**Local option**

With Docker Compose installed, run these commands from a terminal.

```sh
git clone https://github.com/enginekabir/relay-wallet.git
cd relay-wallet
docker compose up --build
```

Open [the dashboard](http://127.0.0.1:3400). In a second terminal in the same directory, use `docker compose exec app npm test` or `docker compose exec app npm run benchmark`. Stop with `docker compose down`. The local database persists in a named volume.

## What happens under load?

In [one local benchmark](docs/benchmark.json), 500 HTTP requests represented 20 purchases. Each group of 25 clients sent the same key at once. PostgreSQL recorded **20 purchases and 20 debits**. The API returned **480 replays**. Starting at ₦5,000, the account ended at exactly ₦0 after 20 purchases of ₦250.

Median latency was 41.46 ms and p95 was 76.61 ms. These are synthetic loopback measurements with application logging disabled. Timing varies by machine. The benchmark checks IDs, response codes, debit count and final balance on every run. It uses an isolated schema and deletes it afterward.

## Run without Compose

Use Node.js 24 and an empty, dedicated PostgreSQL database. The database role needs permission to create schemas. Clone this branch and install dependencies.

```sh
git clone https://github.com/enginekabir/relay-wallet.git
cd relay-wallet
npm ci
```

If you have Docker, you can start a disposable local database with the following command. The example password is only for this loopback demo.

```sh
docker run --rm -d --name relay-db -p 127.0.0.1:55432:5432 -e POSTGRES_PASSWORD=localdemo -e POSTGRES_DB=relay postgres:17
```

Once PostgreSQL is ready, set the connection string in the terminal you will use. Replace the example if using your own local database.

**Windows PowerShell**

```powershell
$env:DATABASE_URL="postgres://postgres:localdemo@127.0.0.1:55432/relay"
npm test
npm start
```

**macOS or Linux**

```sh
export DATABASE_URL=postgres://postgres:localdemo@127.0.0.1:55432/relay
npm test
npm start
```

Open http://127.0.0.1:3400. Stop the app with Ctrl+C. To discard the disposable Docker database, run `docker stop relay-db`.

## Reproduce a duplicate and a timeout

1. Start with ₦5,000. Leave the 1 GB plan selected. Click **Send 20 identical requests** once. Expect one ₦500 debit, 19 replays and a ₦4,500 balance. Each new button click creates a new purchase key.
2. Select **Check ×12**. With no provider reply, all checks leave the debit pending. A timeout alone is insufficient evidence for a refund.
3. Select **Failure**. The simulator records a definitive failure and runs 12 concurrent checks. The balance returns to ₦5,000 once.
4. Make another purchase and select **Success**. The debit stands and the status becomes completed.

## Design decisions

- The server prices each plan in integer kobo. A unique wallet/key pair reserves the purchase inside the debit transaction. A competing insert waits for the winner, then fetches the saved ID and current status. Changing the plan or recipient with the same key returns HTTP 409.
- A conditional balance update protects against competing purchases with different keys. The debit, order and ledger entry commit together. A failed insert rolls them all back.
- The purchase UUID doubles as the provider reference. Reconciliation reads the simulated outcome before taking a row lock. Only a pending purchase can transition to completed or refunded. A unique ledger entry per purchase and kind provides a second guard against duplicate refunds.
- Application logs include time, event, status and transaction ID. They omit the phone number, headers and request key. The demo database holds the supplied number, so use synthetic data only.

## Wallet access and monitoring

By default, the app is a single-user localhost demo. To try separate wallets, set `WALLET_KEYS` before startup to a JSON object mapping account names to unique 32–128 character alphanumeric keys. For example, run this in PowerShell before `npm start` or `docker compose up`:

```powershell
$env:WALLET_KEYS = node -e "console.log(JSON.stringify({alice:crypto.randomUUID(),bob:crypto.randomUUID()}))"
$env:WALLET_KEYS
```

Enter one generated key in the dashboard. Reload to switch accounts. The browser keeps the key in memory. API clients send `Authorization: Bearer <key>`. Never commit the generated values. The server chooses the wallet from the key. Each account starts with ₦5,000. This local control does not provide user registration or production identity management.

The dashboard compares the stored balance to the opening balance plus signed ledger entries. A nonzero difference warrants investigation. The [architecture notes](docs/architecture.md) explain what the check can miss.

## HTTP interface

| Method and route | Input and result |
| --- | --- |
| GET /health | Database connectivity, accessible without a key |
| GET /metrics | Wallet-specific counts, oldest pending age in seconds and ledger difference in kobo |
| GET /wallet | Balance in kobo, plan prices and the latest 30 purchases |
| POST /purchases | Idempotency-Key header (8–96 letters, digits, underscores or hyphens) and JSON `{"plan":"standard","phone":"08000000000"}`. Returns 201 for a new purchase or 200 on replay |
| POST /simulator/:id | JSON `{"outcome":"success"}` or `{"outcome":"failure"}`. The first result is final |
| POST /purchases/:id/reconcile | JSON `{}`. Check the original reference without sending another purchase |

## Tests and boundaries

Jest and Supertest run against PostgreSQL in a randomly named schema that is dropped after testing. The suite covers concurrent duplicates, conflicting inputs, competing debits, missing provider responses, success, concurrent refunds, invalid requests and a forced ledger write failure.

The tests also check account isolation, invalid key configuration and detection of ledger discrepancies. The simulator lets the user choose outcomes. Do not expose it publicly or use real funds. Production work would include managed identity, a real provider adapter, durable retry scheduling, access controls, and alerts on pending age and ledger discrepancies. No production impact has been measured.
