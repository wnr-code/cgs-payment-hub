# CGS Payment Hub

Cloudflare Workers + D1 payment orchestration scaffold for `pay.cgs.my.id`. The repository contains the CGS-branded admin PWA, a tokenized `/checkout/{checkout_token}` surface, payment/order APIs, a signed Trakteer-style ingress contract, HMAC-signed outbound webhooks, and an auditable retry outbox.

> **Integration boundary:** no payment-gateway credentials or official Trakteer signing specification were provided. Payment intents are created as `PENDING`; this repository does not invent QRIS data, redirect to Trakteer, or simulate a live payment. To collect funds, connect an authorized payment provider adapter and map its documented webhook into the signed event contract below. Until then, checkout is honest about the missing payment instructions.

## Stack and structure

- `src/worker/` — Cloudflare Worker routes, D1 persistence, auth, verification, audit, and webhook outbox.
- `src/client/` — React admin UI and customer checkout view.
- `cgs_payment_hub.html` — named dashboard entry page; `/` opens the same dashboard.
- `checkout.html` — page shell used for `/checkout/{checkout_token}`.
- `migrations/0001_initial_schema.sql` — D1 schema for applications, credentials, orders, payments, provider accounts, events, deliveries, idempotency, admins, and audit logs.

## Local setup

1. Install dependencies:

   ```sh
   npm install
   ```

2. The configured D1 binding is `bin-pay` and `wrangler.toml` already points to the supplied Cloudflare database id. Confirm `database_name` matches the database name shown in your Cloudflare dashboard. If you intentionally create a different database, update both its `database_name` and `database_id` here.

3. Apply the schema locally:

   ```sh
   npm run db:migrate:local
   ```

4. Create a local `.dev.vars` (it is git-ignored) with strong, unique secrets:

   ```dotenv
   ENVIRONMENT=development
   PUBLIC_BASE_URL=http://localhost:8787
   ADMIN_API_KEY=<at-least-32-random-characters>
   CHECKOUT_TOKEN_SECRET=<at-least-32-random-characters>
   CREDENTIALS_ENCRYPTION_KEY=<base64-encoded-32-byte-key>
   ```

   For example, generate values with `openssl rand -hex 32` and `openssl rand -base64 32`. Do not use the example values in production.

5. Build and start the Worker preview:

   ```sh
   npm run build
   npm run cf:dev
   ```

   Wrangler binds to `0.0.0.0` for the preview. `/` opens the admin dashboard; `/healthz` checks D1.

## Production setup

- Set `PUBLIC_BASE_URL=https://pay.cgs.my.id` and `ENVIRONMENT=production` in the Worker configuration.
- Attach the Cloudflare custom domain `pay.cgs.my.id` to this Worker (or add the matching custom-domain route) and verify DNS/TLS before sharing checkout URLs.
- Confirm the `bin-pay` binding in `wrangler.toml` targets the intended D1 database, then run `npm run db:migrate:remote` to apply the schema.
- Upload secrets with `wrangler secret put`, or use the manual GitHub Actions workflow at `.github/workflows/sync-cloudflare-worker-secrets.yml`. For the workflow, add `CLOUDFLARE_API_TOKEN`, `ADMIN_API_KEY`, `CHECKOUT_TOKEN_SECRET`, and `CREDENTIALS_ENCRYPTION_KEY` as repository Actions secrets, and `CLOUDFLARE_ACCOUNT_ID` as an Actions variable. The target Worker must already exist. This workflow only uploads and lists secret names; it does not deploy the Worker or migrate D1.
- Build and deploy with `npm run deploy`.
- Put the admin UI and `/api/v1/admin/*` behind Cloudflare Access or an equivalent trusted access policy. The admin key is held only in page memory by the dashboard, but same-origin XSS prevention and network access restrictions remain important.
- Keep `CREDENTIALS_ENCRYPTION_KEY` stable and backed up. Rotating it requires re-encrypting stored provider and application webhook secrets before the old key is discarded.

## Worker previews

Cloudflare PR previews use `ENVIRONMENT=preview` and `https://preview.invalid` and intentionally have no D1 binding. This keeps preview builds isolated from production payments and prevents live checkout URLs from being generated. Static UI can be previewed; API and checkout routes return 503 until a dedicated staging D1 database is provisioned and added under `[previews.d1_databases]`. Do not reuse the production D1 ID for branch previews.

## Payment lifecycle

1. An application backend authenticates with its `cgs_live_…` API key and calls `POST /api/v1/payments/create` with an `Idempotency-Key`.
2. The Worker validates IDR amount, app ownership, metadata size, and idempotency. It creates a `PENDING` order/payment and returns a CGS checkout URL. Checkout tokens are HMAC-derived; only their SHA-256 hashes are stored in D1.
3. `/checkout/{checkout_token}` reads status from D1 and stays on the CGS domain. The customer browser has no endpoint to mark a payment paid.
4. A provider must send the signed, verified payment event described below. The Worker checks signature, event id, payment/reference, exact amount, currency, expiry, and current state before the only `PENDING → PAID` transition in the codebase. D1 triggers independently reject direct `PAID` writes without a linked accepted provider event, and prevent reversing a paid state.
5. After the transaction commits, a D1-backed outbox signs the app callback with HMAC and retries with capped exponential backoff. Scheduled Workers drain retries; delivery is at-least-once, so client applications should deduplicate by event id. Payment events and audit logs are append-only in D1.

### Signed provider event contract

`POST /api/v1/webhooks/trakteer` (alias: `/api/v1/trakteer/webhook-ingress`) expects an HMAC-SHA256 signature of the **exact raw JSON request body**:

```text
X-Trakteer-Signature: sha256=<64 lowercase hex chars>
```

The connector secret is configured in the dashboard's **Trakteer Connector** module. The accepted normalized event shape is:

```json
{
  "id": "provider-event-unique-id",
  "event": "payment.verified",
  "data": {
    "payment_id": "pay_<id>",
    "reference_code": "CGS0123456789",
    "provider_reference": "provider-transaction-id",
    "amount": 15000,
    "currency": "IDR",
    "status": "PAID",
    "paid_at": "2026-12-09T12:30:00.000Z"
  }
}
```

Provide either `payment_id` or `reference_code` (both may be present). Supported event types are `payment.verified`, `tip.verified`, and `donation.settled`; `data.status` must be `PAID`, `SUCCESS`, `SETTLED`, or `VERIFIED`. Invalid signatures, mismatched amount/currency, replayed IDs with changed bodies, expired orders, and already-processed payments never create a new PAID transition. If the official Trakteer webhook payload/signing format differs, build a provider-specific verifier/normalizer; do not disable signature verification or trust a client-supplied status field.

### Outbound app webhook

The Worker sends `POST` with stable `X-CGS-Event-Id`, unique `X-CGS-Delivery-Id`, `X-CGS-Timestamp`, and:

```text
X-CGS-Signature: sha256=HMAC_SHA256(webhook_secret, timestamp + "." + raw_body)
```

Only HTTPS public webhook URLs are accepted; redirects are not followed. The receiver should compare signatures in constant time, enforce a short timestamp tolerance, and deduplicate event ids.

## API surface

### Application backend (application API key)

- `POST /api/v1/payments/create` (also `POST /api/v1/intents`) — create pending order/payment; requires `Idempotency-Key`.
- `GET /api/v1/payments` — list the authenticated app's payments; optional `limit` and `status` filters.
- `GET /api/v1/payments/{payment_id}` — retrieve one app-owned payment.
- `GET /api/v1/orders/{order_id}/status` — retrieve app-owned order status.
- `GET /api/v1/checkout/{checkout_token}` — public checkout status read endpoint (token-scoped).

### Admin (header `X-Admin-Key`)

- `GET /api/v1/admin/overview`
- `GET|POST /api/v1/admin/applications` — create returns API key and webhook secret once.
- `PUT /api/v1/admin/applications/{app_id}`
- `GET|PUT /api/v1/admin/providers/trakteer`
- `GET /api/v1/admin/webhook-deliveries`
- `GET /api/v1/admin/payment-events`
- `GET /api/v1/admin/audit-logs`
- `GET /api/v1/admin/settings`
- `POST /api/v1/webhooks/replay` — manual replay, admin-only.

## Verification

```sh
npm run typecheck
npm test
npm run build
```
