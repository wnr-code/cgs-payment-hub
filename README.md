# CGS Payment Hub

Cloudflare Workers + D1 payment orchestration for `pay.cgs.my.id`. The repository contains the CGS admin PWA, tokenized `/checkout/{checkout_token}` pages, app payment APIs, Trakteer checkout creation through the community `@fomnn/trakteer@0.0.3` client, provider-authenticated settlement ingress, HMAC-signed outbound webhooks, and an auditable retry outbox.

> **Important:** `@fomnn/trakteer` is an unofficial community client and uses undocumented Trakteer web endpoints for checkout creation. It can change or be blocked without notice. It creates a pending provider session; it does not verify settlement. CGS marks a payment `PAID` only after an accepted, HMAC-signature-verified event has the expected reference and exact amount/currency. Trakteer's native shared-token header is not a signature and can only be acknowledged; it never settles a payment. Unknown or mismatched payloads are rejected, never treated as payment.

## Stack and structure

- `src/worker/` — Cloudflare Worker routes, D1 persistence, auth, verification, audit, and webhook outbox.
- `src/client/` — React admin UI and customer checkout view.
- `cgs_payment_hub.html` — named dashboard entry page; `/` opens the same dashboard.
- `checkout.html` — page shell used for `/checkout/{checkout_token}`.
- `migrations/0001_initial_schema.sql` and `migrations/0002_trakteer_checkout_and_auth.sql` — D1 schema and upgrades for applications, credentials, Trakteer sessions, authenticated provider events, deliveries, idempotency, admins, and audit logs.
- `vendor/fomnn-trakteer/` — MIT-licensed source snapshot of `@fomnn/trakteer@0.0.3`; see `UPSTREAM.md` for the pinned upstream commit and the small local cache adaptation.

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
   # Optional; otherwise use the encrypted token saved in the Trakteer Connector.
   TRAKTEER_WEBHOOK_TOKEN=<existing-Trakteer-token>
   ```

   For example, generate values with `openssl rand -hex 32` and `openssl rand -base64 32`. Do not use the example values in production. The Trakteer token is provider-issued; do not replace it with a generated value.

5. Build and start the Worker preview:

   ```sh
   npm run build
   npm run cf:dev
   ```

   Wrangler binds to `0.0.0.0` for the preview. `/` opens the admin dashboard; `/healthz` checks D1.

## Production setup

- Set `PUBLIC_BASE_URL=https://pay.cgs.my.id` and `ENVIRONMENT=production` in the Worker configuration.
- Attach the Cloudflare custom domain `pay.cgs.my.id` to this Worker (or add the matching custom-domain route) and verify DNS/TLS before sharing checkout URLs.
- This account has reached the Workers Free limit of five Cron Triggers, so `wrangler.toml` does not request a cron. Successful authenticated API/webhook requests and valid checkout reads opportunistically run expiration and outbox retry work at most once per active isolate per minute. During idle periods, retries and expiration are delayed until traffic resumes. Restore a cron only after an account-level slot is available.
- Confirm the `bin-pay` binding in `wrangler.toml` targets the intended D1 database, then run `npm run db:migrate:remote` to apply the schema. Alternatively, use the manual **Migrate Cloudflare D1** GitHub Actions workflow with `confirm_apply=yes` and the `CLOUDFLARE_API_TOKEN` Actions secret. That workflow only inspects/applies D1 migrations; it does not deploy or delete a Worker. It must be present on the repository's default branch before GitHub allows manual dispatch.
- Upload secrets with `wrangler secret put`, or use the manual GitHub Actions workflow at `.github/workflows/sync-cloudflare-worker-secrets.yml`. For the workflow, add `CLOUDFLARE_API_TOKEN`, `ADMIN_API_KEY`, `CHECKOUT_TOKEN_SECRET`, and `CREDENTIALS_ENCRYPTION_KEY` as repository Actions secrets, and `CLOUDFLARE_ACCOUNT_ID` as an Actions variable. `TRAKTEER_WEBHOOK_TOKEN` is an optional Actions secret; when present, the workflow syncs it as a Worker secret. The target Worker must already exist. This workflow only uploads and lists secret names; it does not deploy the Worker, migrate D1, or delete the Worker.
- After the D1 migration, open **Trakteer Connector** in the admin dashboard and configure the creator **user ID** (not the page slug) and the existing Trakteer native token as a fallback. Prefer the Worker secret `TRAKTEER_WEBHOOK_TOKEN` for ingress; the secret-sync workflow can upload it without deploying or migrating. Do not rotate the token in Trakteer; keep the existing value. Set Trakteer's webhook URL to `https://pay.cgs.my.id/api/v1/webhooks/trakteer`. Trakteer ingress authenticates the static `X-Webhook-Token`, not an HMAC signature from Trakteer. A valid native request receives acknowledgment only and cannot settle a payment.
- Build and deploy with `npm run deploy`.
- Put the admin UI and `/api/v1/admin/*` behind Cloudflare Access or an equivalent trusted access policy. The admin key is held only in page memory by the dashboard, but same-origin XSS prevention and network access restrictions remain important.
- Keep `CREDENTIALS_ENCRYPTION_KEY` stable and backed up. Rotating it requires re-encrypting stored provider and application webhook secrets before the old key is discarded.

## Worker previews

Cloudflare PR previews use `ENVIRONMENT=preview` and `https://preview.invalid` and intentionally have no D1 binding. This keeps preview builds isolated from production payments and prevents live checkout URLs from being generated. Static UI can be previewed; API and checkout routes return 503 until a dedicated staging D1 database is provisioned and added under `[previews.d1_databases]`. Do not reuse the production D1 ID for branch previews.

## Payment lifecycle

1. An application backend authenticates with its `cgs_live_…` API key and calls `POST /api/v1/payments/create` with an `Idempotency-Key` and an IDR amount. `payment_method` defaults to `qris`; amounts must be a multiple of the active Trakteer unit price unless the app explicitly requests `rounding: "up"`.
2. The Worker validates the app, idempotency, method, creator unit price, and requested amount. It reserves a local `PENDING` order and creates a Trakteer session using `@fomnn/trakteer@0.0.3`. The response includes a CGS checkout URL and provider instructions. QRIS is shown in the CGS checkout when the package can extract its payload; an approved hosted provider URL is also available. Checkout tokens are HMAC-derived; only their SHA-256 hashes are stored in D1.
3. `/checkout/{checkout_token}` reads status from D1, shows the payment instructions, and polls status. The customer browser has no endpoint to mark a payment paid.
4. Trakteer's native shared-token webhook is acknowledged but cannot settle. A trusted adapter must validate the provider transaction and send a normalized event signed over the exact raw JSON body with HMAC-SHA256. CGS then checks the signature, reference, exact amount/currency, expiry, and current state. D1 triggers independently require a linked accepted, signature-verified event and prevent reversing a paid state. There is no manual `PAID` action.
5. After the transaction commits, a D1-backed outbox signs the app callback with HMAC and retries with capped exponential backoff. On this Free-plan account, successful authenticated API/webhook requests and valid checkout reads opportunistically drain due retries and expire old payments; during idle periods, maintenance waits for the next eligible request. Delivery is at-least-once, so client applications should deduplicate by event id. Payment events and audit logs are append-only in D1.

### Trakteer checkout and inbound settlement

`@fomnn/trakteer@0.0.3` provides creator unit details, payment methods, hosted payment creation, and (when available) a QRIS payload. The payment amount passed to `TrakteerPayment.createPayment` is a **unit count**, not rupiah; CGS converts the app's IDR amount using the creator's current active unit price. Available public methods are returned by `GET /api/v1/payment-methods`. OVO/LinkAja require a phone number starting with `08`; Jenius requires a cashtag.

The package does not verify settlement. Trakteer's native webhook may send its configured shared token:

```text
POST /api/v1/webhooks/trakteer
X-Webhook-Token: <existing Trakteer token>
```

Ingress checks the static `X-Webhook-Token` in constant time. The Worker secret `TRAKTEER_WEBHOOK_TOKEN` takes precedence; if it is absent, the encrypted Trakteer Connector token in D1 is the backward-compatible fallback. A mismatch returns HTTP `401 invalid_provider_token`; a match receives HTTP `202 SIGNATURE_REQUIRED`. This acknowledgment does not normalize or record the event and never changes payment/order status. The native token may be 31 characters and is accepted as-is; it is not an HMAC secret. The optional `X-Trakteer-Signature` path is for a trusted settlement adapter, not a signature sent by Trakteer. Separately, outgoing app callbacks use `X-CGS-Signature` with each app's own `whSecret`.

Settlement requires a trusted adapter to validate the Trakteer transaction, normalize it to the event shape below, and sign the **exact raw JSON body** with HMAC-SHA256 using the configured HMAC signing secret:

```text
X-Trakteer-Signature: sha256=<64 lowercase hex chars>
```

The normalized event shape is:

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

Provide either `payment_id` or `reference_code` (both may be present). Supported normalized event types are `payment.verified`, `tip.verified`, and `donation.settled`; `data.status` must be `PAID`, `SUCCESS`, `SETTLED`, or `VERIFIED`. The configured secret is encrypted at rest. The event ledger records signature verification, authentication method, provider event id, and body hash. Invalid tokens/signatures, shared-token-only events, mismatched reference/amount/currency, replayed IDs with changed bodies, expired orders, and already-processed payments never create a new PAID transition.

### Outbound app webhook — `CGS Payment Hub → application`

The Worker signs this direction with the destination application's own `whSecret` (`webhook_secret` returned once when the application is created). This is not the Trakteer ingress token. The Worker sends `POST` with stable `X-CGS-Event-Id`, unique `X-CGS-Delivery-Id`, `X-CGS-Timestamp`, and:

```text
X-CGS-Signature: sha256=HMAC_SHA256(webhook_secret, timestamp + "." + raw_body)
```

Only HTTPS public webhook URLs are accepted; redirects are not followed. The receiver should compare signatures in constant time, enforce a short timestamp tolerance, and deduplicate event ids.

## API surface

### Application backend (application API key)

- `GET /api/v1/payment-methods` — list Trakteer methods currently available for hosted checkout.
- `POST /api/v1/payments/create` (also `POST /api/v1/intents`) — create Trakteer session, pending order/payment, and CGS checkout URL; requires `Idempotency-Key`.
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
