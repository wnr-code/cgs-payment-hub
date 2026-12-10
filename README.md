# CGS Payment Hub

Cloudflare Workers + D1 payment orchestration for `pay.cgs.my.id`. The repository contains the CGS admin PWA, public tokenized `/checkout/{checkout_token}` pages, app payment APIs, Trakteer checkout creation through the community `@fomnn/trakteer@0.0.3` client, authenticated settlement ingress, HMAC-signed app webhooks, and a retryable D1 outbox.

> **Important:** `@fomnn/trakteer` is an unofficial community client that uses undocumented Trakteer endpoints; it can change or be blocked without notice. Creating a provider session does not prove payment. A native Trakteer webhook may transition a payment to `PAID` only after its shared `X-Webhook-Token` is authenticated, `transaction_id` is idempotent, and the payment reference, exact IDR amount, expiry, and pending state match. An optional HMAC settlement-adapter path remains for compatibility, but is not required for native Trakteer events. Outgoing app callbacks use a separate per-app `whSecret` and `X-CGS-Signature`.

## Stack and structure

- `src/worker/` — Worker routes, D1 persistence, authentication, settlement verification, audit, and delivery outbox.
- `src/client/` — React admin dashboard and customer checkout view.
- `public/` — PWA manifest, icons, and a service worker that caches only the static shell/assets.
- `cgs_payment_hub.html` — dashboard entry page; `/` opens the same dashboard.
- `checkout.html` — page shell used for `/checkout/{checkout_token}`.
- `migrations/0001_initial_schema.sql` through `migrations/0003_trakteer_token_settlement_and_checkout.sql` — D1 schema and upgrades for applications, provider credentials, checkout sessions, authenticated events, deliveries, idempotency, return URLs, app prefixes, and settlement guards.
- `vendor/fomnn-trakteer/` — MIT-licensed source snapshot of `@fomnn/trakteer@0.0.3`; see `UPSTREAM.md` for the pinned upstream commit and the local cache adaptation.

## Local setup

1. Install dependencies:

   ```sh
   npm install
   ```

2. `wrangler.toml` binds `bin-pay` to the verified D1 database `paycgs-hub`. The repository records its D1 ID, and the manual migration workflow checks that both the configured binding and Cloudflare's live inventory match that exact target before applying changes. Re-verify the name and ID if the target is ever changed.

3. For isolated local development, apply the migrations to the local Wrangler database:

   ```sh
   npm run db:migrate:local
   ```

4. Create a local `.dev.vars` (git-ignored) with strong, unique secrets:

   ```dotenv
   ENVIRONMENT=development
   PUBLIC_BASE_URL=http://localhost:8787
   ADMIN_API_KEY=<at-least-32-random-characters>
   CHECKOUT_TOKEN_SECRET=<at-least-32-random-characters>
   CREDENTIALS_ENCRYPTION_KEY=<base64-encoded-32-byte-key>
   # Optional local Worker secret; otherwise configure a fallback in Trakteer Connector.
   TRAKTEER_WEBHOOK_TOKEN=<existing-Trakteer-token>
   ```

   Generate local secrets with `openssl rand -hex 32` and `openssl rand -base64 32`. Do not use example values in production. The Trakteer token is provider-issued; do not rotate or replace it as part of setup.

5. Build and start the Worker preview:

   ```sh
   npm run build
   npm run cf:dev
   ```

   Wrangler binds to `0.0.0.0`; `/` opens the admin dashboard and `/healthz` checks D1.

## Production setup

- Set `PUBLIC_BASE_URL=https://pay.cgs.my.id` and `ENVIRONMENT=production` in Worker configuration.
- Attach the Cloudflare custom domain `pay.cgs.my.id` to this Worker (or add the matching custom-domain route) and verify DNS/TLS before sharing checkout URLs.
- This Cloudflare account has reached the Workers Free limit of five Cron Triggers, so `wrangler.toml` does not request a cron. Successful authenticated API/webhook requests and valid checkout reads opportunistically expire old payments and drain due outbox retries, at most once per active isolate per minute. During idle periods, maintenance waits for the next eligible request.
- **Before a remote migration or deploy, get explicit owner approval.** Use the manual `.github/workflows/migrate-cloudflare-d1.yml` workflow: it can inspect D1 read-only, while its apply path is limited to `main`, requires an explicit `confirm_apply=yes`, and verifies the configured `bin-pay` name/ID against Cloudflare's live `paycgs-hub` inventory before applying migrations. No remote migration is run automatically by tests or builds.
- Upload Worker secrets with `wrangler secret put`, or use the manual workflow at `.github/workflows/sync-cloudflare-worker-secrets.yml`. The workflow only uploads/lists secret names; it does not deploy a Worker or apply D1 migrations. The target Worker must already exist.
- Configure the Trakteer creator **user ID** (not the page slug) and, when needed, the existing native token as the encrypted D1 fallback in the admin dashboard. Prefer Worker secret `TRAKTEER_WEBHOOK_TOKEN`; it takes precedence over the D1 fallback. Do not rotate the provider token. Set the Trakteer webhook URL to `https://pay.cgs.my.id/api/v1/webhooks/trakteer`. After applying the prefix migration, assign a unique 2–5 character prefix and an HTTPS relay URL to any legacy active application before it can create new payments.
- HMAC secret for a separate settlement adapter is optional. It is not the native Trakteer token and is not an app's `whSecret`.
- Put the admin UI and `/api/v1/admin/*` behind Cloudflare Access or an equivalent trusted access policy. The admin key is held only in tab memory; XSS prevention and network restrictions remain important.
- Keep `CREDENTIALS_ENCRYPTION_KEY` stable and backed up. Rotating it requires re-encrypting provider and app webhook secrets before discarding the old key.

## Worker previews

Cloudflare PR previews use `ENVIRONMENT=preview` and `https://preview.invalid` and intentionally have no D1 binding. This isolates previews from production payments and prevents live checkout URLs from being generated. Static UI can be previewed; API and checkout routes return 503 until a dedicated staging D1 database is provisioned. Do not reuse the production D1 ID for branch previews.

## PWA and TWA surface

The dashboard links `public/manifest.webmanifest` and registers a same-origin service worker in production (the public checkout does not register it). The build emits `asset-manifest.json`; installation pre-caches the dashboard entry's hashed JS/CSS/fonts plus its static shell. `/api/*`, `/checkout/*`, health checks, and tokenized payment/status data remain network-only so offline clients cannot display stale payment state. The dashboard shows an offline notice; offline use is limited to opening the shell, while payment initiation, verification, and return-to-app flows require a live network.

The manifest uses a standalone `pay.cgs.my.id` scope and slate/sky CGS branding. A Trusted Web Activity still requires a verified Android application package ID and signing-certificate SHA-256 fingerprint published in `/.well-known/assetlinks.json`; those app-signing identifiers must be supplied by the Android owner and must not be guessed. Admin API routes remain protected independently of whether the dashboard is installed as a PWA/TWA, while the checkout page remains public and token-scoped.

## Payment lifecycle

1. An application backend authenticates with its `cgs_live_…` API key and calls `POST /api/v1/payments/create` with an `Idempotency-Key`, an IDR amount, and optionally `return_url`. `payment_method` defaults to `qris`. Amounts must be a multiple of the active Trakteer unit price unless the app explicitly sends `rounding: "up"`. For example, a request for Rp1,500 with a Rp5,000 unit price is stored as `requested_amount=1500`, charged as `amount=5000`, and shown transparently on checkout; no silent rounding occurs.
2. The Worker validates the app, idempotency, method, creator unit price, and amount; creates a local `PENDING` order/payment and a Trakteer session; and returns a CGS URL at `https://pay.cgs.my.id/checkout/{checkout_token}`. The browser receives an in-page QR payload only—never a Trakteer checkout URL. If the selected method cannot provide an inline QR payload, the local payment is failed rather than sent to an external provider page. Checkout tokens are HMAC-derived; only their SHA-256 hashes are stored in D1.
3. `/checkout/{checkout_token}` is public, requires no CGS login, remains on the CGS domain, displays payment/reference details, and polls D1 for status. The browser has no endpoint that can mark a payment paid. After server-confirmed `PAID`, the customer can click the validated `return_url`; otherwise the source app can poll its authenticated order-status endpoint.
4. Trakteer's native webhook is authenticated with `X-Webhook-Token`. CGS deduplicates by provider `transaction_id`, matches the exact generated app-prefixed reference (for example, `[QRN-…]` in the support message), exact amount and currency, expiry, and pending state, then records an accepted event, changes payment/order to `PAID`, writes an audit log, and enqueues the app relay in D1. No external settlement HMAC event is required. A database trigger independently enforces the authenticated-event match and prevents reversing `PAID`; there is no browser or manual-admin `PAID` action.
5. The D1 outbox signs each callback using the target app's `whSecret` and `X-CGS-Signature`; it records HTTP result, latency, attempt count, and retry state. HTTP responses `>=300` and network errors are retried with capped exponential backoff; redirects are not followed. Delivery is at-least-once, so apps should deduplicate by event ID. Payment events and audit logs are append-only.

### Trakteer ingress and optional adapter

The native endpoint is:

```text
POST /api/v1/webhooks/trakteer
X-Webhook-Token: <existing Trakteer token>
```

The Worker secret takes precedence. If it is absent, the encrypted Trakteer Connector token in D1 is used as fallback. Token mismatches return `401`; an authenticated event that is processed or deterministically rejected returns HTTP `200` so Trakteer does not treat a valid callback as a failed delivery. Only a successful event with all exact payment matches can create `PAID`.

Native payloads are normalized from the transaction fields, including `transaction_id`, `status`, `price`/`amount`, `currency`, and the generated reference in `supporter_message`/`support_message`. Missing/invalid identity, reference, amount, or currency is not settled. Amount and currency mismatches, missing payments, already-processed orders, expiry, and changed-body reuse of a transaction ID are recorded/rejected without a new paid transition.

An optional trusted settlement adapter may continue to send normalized events with `X-Trakteer-Signature: sha256=<64 hex chars>`, signing the exact raw JSON body with its separately configured HMAC secret. Supported event types are `payment.verified`, `tip.verified`, and `donation.settled`; this is not a header sent by Trakteer and is not required for native ingress. Both paths use the same exact reference/amount/currency checks and outgoing outbox.

### Outgoing app webhook — `CGS Payment Hub → application`

Each application has an app-specific prefix, API credential, destination webhook URL, and `whSecret`. The Worker sends `POST` with stable `X-CGS-Event-Id`, unique `X-CGS-Delivery-Id`, `X-CGS-Timestamp`, and:

```text
X-CGS-Signature: sha256=HMAC_SHA256(whSecret, timestamp + "." + raw_body)
```

The payload distinguishes `amount` (actual amount charged) from `requested_amount` (before explicit rounding). Receivers should compare signatures in constant time, enforce a short timestamp tolerance, and deduplicate event IDs. The Trakteer ingress token, optional adapter secret, and per-app `whSecret` are different credentials.

## API surface

### Application backend (application API key)

- `GET /api/v1/payment-methods` — list currently available Trakteer methods; create succeeds only when the selected session can be rendered in-page as a QR.
- `POST /api/v1/payments/create` (also `POST /api/v1/intents`) — create a pending payment and CGS checkout URL; requires `Idempotency-Key`. Supports explicit `rounding: "up"` and HTTPS public `return_url`.
- `GET /api/v1/payments` — list the authenticated app's payments; optional `limit` and `status` filters.
- `GET /api/v1/payments/{payment_id}` — retrieve one app-owned payment.
- `GET /api/v1/orders/{order_id}/status` — retrieve app-owned order status, including `return_url`.
- `GET /api/v1/checkout/{checkout_token}` — public, token-scoped checkout status and in-page QR instructions.

### Admin (header `X-Admin-Key`)

- `GET /api/v1/admin/overview`
- `GET|POST /api/v1/admin/applications` — create an app with a unique 2–5 character prefix and required HTTPS webhook URL; return API key/`whSecret` once.
- `PUT /api/v1/admin/applications/{app_id}`
- `GET|PUT /api/v1/admin/providers/trakteer`
- `GET /api/v1/admin/webhook-deliveries`
- `GET /api/v1/admin/payment-events`
- `GET /api/v1/admin/audit-logs`
- `GET /api/v1/admin/settings`
- `POST /api/v1/webhooks/replay` — admin-only replay of a failed app delivery.

## Verification

```sh
npm run typecheck
npm test
npm run build
```
