# CGS Payment Hub

Cloudflare Workers + D1 payment orchestration for `pay.cgs.my.id`. The repository contains the CGS admin PWA, public tokenized `/checkout/{checkout_token}` pages, app payment APIs, a CGS-maintained Trakteer client for checkout creation, authenticated settlement ingress, HMAC-signed app webhooks, and a retryable D1 outbox.

> **Important:** CGS now implements the small Trakteer checkout flow it needs in `src/worker/trakteer-client.ts`; there is no `@fomnn/trakteer` package dependency. The implementation still calls unofficial, undocumented Trakteer endpoints that may change or be blocked without notice. Creating a provider session does not prove payment. A native Trakteer webhook may transition a payment to `PAID` only after its shared `X-Webhook-Token` is authenticated, `transaction_id` is idempotent, and the payment reference, exact IDR amount, expiry, and pending state match. An optional HMAC settlement-adapter path remains for compatibility, but is not required for native Trakteer events. Outgoing app callbacks use a separate per-app `whSecret` and `X-CGS-Signature`.

> **Product scope:** The current system supports multiple registered apps, each with its own app credentials, reference prefix, and callback configuration. Checkout uses the shared CGS brand/domain and one primary Trakteer connector. An app may optionally provide its public website URL; CGS safely discovers and proxies a supported site icon, with app initials as fallback. Per-app themes/domains, tenant self-service, and separate provider accounts are not implemented. See [`docs/cgs-pay-platform-overview.md`](docs/cgs-pay-platform-overview.md) for the audited flow and limits.

## Stack and structure

- `src/worker/` — Worker routes, D1 persistence, authentication, settlement verification, audit, and delivery outbox.
- `src/client/` — React admin dashboard, customer checkout view, public Support Developers page, and public bug-report form.
- `public/` — PWA manifest, icons, and a service worker that caches only the static shell/assets.
- `cgs_payment_hub.html` — dashboard entry page; `/` opens the same dashboard.
- `checkout.html` — page shell used for `/checkout/{checkout_token}`.
- `support-developers.html` — public support landing page; `/support` and `/support-developers` resolve to it.
- `report.html` — public bug/error report form; `/report`, `/bug-report`, and `/laporan` resolve to it.
- `migrations/0001_initial_schema.sql` through `migrations/0007_public_report_rate_limits.sql` — CGS `paycgs-hub` D1 schema and upgrades for applications, provider credentials, checkout sessions, authenticated events, deliveries, idempotency, return URLs, app prefixes, settlement guards, outgoing webhook verification, and public support/report rate-limit tables.
- `src/worker/trakteer-client.ts` — CGS-maintained focused Trakteer client for methods, creator unit prices, CSRF-protected checkout creation, QR extraction, and fee previews; `src/worker/trakteer.ts` also sanitizes approved gateway checkout URLs. No SDK package is imported.
- `licenses/` — MIT notice and provenance for the prior upstream client used as a reference during the local implementation rewrite.
- `docs/third-party-integration.md` — source-code feature audit (including optional app website/icon behavior), API/HMAC integration examples, and PWA/APK/TWA installation guide.
- `docs/cgs-pay-platform-overview.md` — audited Indonesian overview of the current multi-app flow, shared checkout, settlement boundary, and white-label limitations.
- `docs/quranku-cgs-payment-cloudflare-worker.md` — cross-repository integration guide for the separate `wnr-code/quran-cgs` project; its Worker/D1/UI instructions must be applied and deployed from QuranKu, not this repo.
- `docs/quranku-cgs-payment-api.md` — generic CGS API quickstart with Node.js/Express examples; QuranKu implementation belongs to `wnr-code/quran-cgs` and should follow the Cloudflare Worker guide above.
- `docs/feature-flow-reference-white-label.md` — reference for planned tenant Login/Register, owner/tenant dashboards, and credit-based white-label features.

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
- `wrangler.toml` schedules `scheduled()` once per minute to expire pending payments, drain up to 20 due outbox deliveries, and prune expired idempotency/public rate-limit records. Successful authenticated API/webhook requests and valid checkout reads remain an opportunistic fallback, at most once per active isolate per minute. This uses one Cloudflare Cron Trigger; the owner confirmed a trigger slot is available.
- Production deployment is available only through the manual `.github/workflows/deploy-cloudflare-worker.yml` workflow on `main`, with `confirm_deploy=yes`. It reruns typecheck/tests/build and requires the core Worker secrets (`ADMIN_API_KEY`, `CHECKOUT_TOKEN_SECRET`, and `CREDENTIALS_ENCRYPTION_KEY`) by name without reading their values. Report-relay secrets (`LAPORAN_APIKEY` and `LAPORAN_APP_ID`) are checked as optional: if either is absent, deployment can proceed, but report submissions remain fail-closed until both are configured. The workflow then deploys the Worker and registers configured Cron Triggers; it does not apply D1 migrations.
- **Before a remote migration, get explicit owner approval.** Use the manual `.github/workflows/migrate-cloudflare-d1.yml` workflow: it can inspect D1 read-only, while its apply path is limited to `main`, requires an explicit `confirm_apply=yes`, and verifies the configured `bin-pay` name/ID against Cloudflare's live `paycgs-hub` inventory before applying migrations. No remote migration is run automatically by tests, builds, or the deployment workflow.
- Upload Worker secrets with `wrangler secret put`, or use the manual workflow at `.github/workflows/sync-cloudflare-worker-secrets.yml`. The workflow only uploads/lists secret names; it does not deploy a Worker or apply D1 migrations. The target Worker must already exist.
- The bug-report form at `/report` proxies submissions server-side to WNR Central Report Relay. Configure `LAPORAN_APIKEY` as a Worker secret (the relay `app_key`) and `LAPORAN_APP_ID` as a Worker secret containing the exact registered relay application ID. The app ID itself is public; storing it server-side keeps it out of client code, and the browser never receives either value or chooses the repository. Apply `0007_public_report_rate_limits.sql` before enabling this endpoint. Do not copy either credential into client code or chat.
- Configure the Trakteer creator **user ID** (not the page slug) and, when needed, the existing native token as the encrypted D1 fallback in the admin dashboard. Prefer Worker secret `TRAKTEER_WEBHOOK_TOKEN`; it takes precedence over the D1 fallback. Do not rotate the provider token. Set the Trakteer webhook URL to `https://pay.cgs.my.id/api/v1/webhooks/trakteer`. After applying the prefix migration, assign a unique 2–5 character prefix and an HTTPS relay URL to any legacy active application before it can create new payments.
- HMAC secret for a separate settlement adapter is optional. It is not the native Trakteer token and is not an app's `whSecret`.
- Put the admin UI and `/api/v1/admin/*` behind Cloudflare Access or an equivalent trusted access policy. The admin key is used only to establish a short-lived, host-only `HttpOnly; Secure; SameSite=Strict` session cookie (8 hours), then discarded from UI memory; the raw key is never stored in localStorage. Logout clears the browser cookie, while a copied stateless cookie remains valid until expiry. Non-sensitive UI preferences may be persisted in localStorage. Refresh revalidates the cookie and reloads financial/event/relay data from D1; XSS prevention and network restrictions remain important.
- Keep `CREDENTIALS_ENCRYPTION_KEY` stable and backed up. Rotating it requires re-encrypting provider and app webhook secrets before discarding the old key.

## Worker previews

Cloudflare PR previews use `ENVIRONMENT=preview` and `https://preview.invalid` and intentionally have no D1 binding. This isolates previews from production payments and prevents live checkout URLs from being generated. Static UI can be previewed; API and checkout routes return 503 until a dedicated staging D1 database is provisioned. Do not reuse the production D1 ID for branch previews.

## PWA and TWA surface

The dashboard links `public/manifest.webmanifest` and registers a same-origin service worker in production (the public checkout does not register it). The build emits `asset-manifest.json`; installation pre-caches the dashboard entry's hashed JS/CSS/fonts plus its static shell. `/api/*`, `/checkout/*`, health checks, and tokenized payment/status data remain network-only so offline clients cannot display stale payment state. The dashboard shows an offline notice; offline use is limited to opening the shell, while payment initiation, verification, and return-to-app flows require a live network.

The manifest uses a standalone `pay.cgs.my.id` scope and slate/sky CGS branding. `GET /.well-known/assetlinks.json` is served by the Worker as `application/json`; it returns an empty statement list until both `TWA_ANDROID_PACKAGE_NAME` and comma/newline-separated `TWA_ANDROID_SHA256_CERT_FINGERPRINTS` are configured. Supply the verified Android application package ID and signing-certificate SHA-256 fingerprints from the Android owner—never guess them. Admin API routes remain protected independently of whether the dashboard is installed as a PWA/TWA, while the checkout page remains public and token-scoped.

On refresh, the dashboard restores only its non-sensitive theme/module/filter preferences from localStorage, revalidates the short-lived HttpOnly admin session cookie, and fetches current mutations, incoming payment events, audit logs, and outgoing relay history from D1. Financial/API responses and the admin key are never placed in localStorage or the service-worker cache.

## Payment lifecycle

1. An application backend authenticates with its `cgs_live_…` API key and calls `POST /api/v1/payments/create` with an `Idempotency-Key`, a positive IDR amount, and optionally `return_url`. The key is retained for 48 hours: reuse it with the same payload to recover the intent within that window. After expiry it may be treated as a new request; any non-null `external_reference` remains unique per app. `payment_method` defaults to `qris`. Trakteer requires whole creator-defined units, so the active unit price is the minimum and rounding step—there is no hard-coded Rp5,000 or fractional-unit assumption. With a creator price of Rp1,000, explicit `rounding: "up"` makes Rp500 become Rp1,000 and Rp1,500 become Rp2,000; with a Rp2,500 creator price, the minimum is Rp2,500 and Rp1,500 rounds to Rp2,500. Higher payment-method minimums still apply. `requested_amount` and the rounded `amount` are stored separately in D1 and shown on checkout.
2. The Worker validates the app, idempotency, method, creator unit price, and amount; creates a local `PENDING` order/payment and a Trakteer session routed through the selected method's gateway (Xendit or Midtrans); and returns a CGS URL at `https://pay.cgs.my.id/checkout/{checkout_token}`. The CGS page displays an inline QR when available. For public Support Developers, a matching production Midtrans public client key may enable the official Snap.js popup on the tokenized CGS checkout; without that configuration, the existing explicit new-tab handoff remains available only for HTTPS URLs on exact Xendit/Midtrans hosts. The exact `https://trakteer.id/payment-status/{order_id}` route is also permitted for Support because the Xendit session flow can return an order ID instead of a partner URL. `noopener`, `noreferrer`, and a no-referrer policy are used for fallback links. Short links and other hosts are never exposed. If neither safe QR nor an allowlisted checkout URL is available, the local payment fails closed with `trakteer_checkout_unavailable` or `support_checkout_unavailable`. Checkout tokens are HMAC-derived; only their SHA-256 hashes are stored in D1.
3. `/checkout/{checkout_token}` is public, requires no CGS login, remains on the CGS domain, displays payment/reference details, and polls D1 for status. The browser has no endpoint that can mark a payment paid. After server-confirmed `PAID`, the customer can click the validated `return_url`; otherwise the source app can poll its authenticated order-status endpoint.
4. Trakteer's native webhook is authenticated with `X-Webhook-Token`. The [official Trakteer webhook guide](https://help.trakteer.id/help-center/articles/70/panduan-webhook) documents top-level `transaction_id`, `type`, `created_at`, `supporter_message`, `price` (total unit price), and `net_amount` (net after deductions). Native events default to `IDR` when currency is omitted and use `created_at` if `paid_at` is absent. CGS deduplicates by `transaction_id`, matches the exact generated app-prefixed reference (for example, `[QRN-…]` in the support message), exact gross amount (`price` has priority; if absent, the parser accepts `amount`, `paid_amount`, or `support_amount` at the root or under `data`), expiry, and pending state, then records an accepted event, changes payment/order to `PAID`, writes an audit log, and enqueues the app relay in D1. `net_amount` is retained for audit only; it is not proof of the billed amount. No overpayment tolerance or external settlement HMAC event is required. A database trigger independently enforces the authenticated-event match and prevents reversing `PAID`; there is no browser or manual-admin `PAID` action.
5. The D1 outbox signs each callback using the target app's `whSecret` and `X-CGS-Signature`; it records HTTP result, latency, attempt count, and retry state. HTTP responses `>=300` and network errors are retried with exponential delays starting at 60 seconds, doubling per attempt and capped at 6 hours, for at most 10 attempts before `DEAD`; redirects are not followed. The minute Cron drains due items in batches of up to 20. Delivery is at-least-once, so apps should deduplicate by event ID. Payment events and audit logs are append-only.

### Trakteer ingress and optional adapter

The native endpoint is:

```text
POST /api/v1/webhooks/trakteer
X-Webhook-Token: <existing Trakteer token>
```

The Worker secret takes precedence. If it is absent, the encrypted Trakteer Connector token in D1 is used as fallback. Token mismatches return `401`; an authenticated event that is processed or deterministically rejected returns HTTP `200` so Trakteer does not treat a valid callback as a failed delivery. Only a successful event with all exact payment matches can create `PAID`.

Native payloads follow the official Trakteer example: `transaction_id`, `type`, `created_at`, `supporter_message`, `price`, and optional `net_amount`; `status` and `currency` may be absent. Native authenticated events therefore default to `IDR`, and use `created_at` as the event time if `paid_at` is absent. The parser prefers gross `price`; if it is absent, it accepts gross aliases `amount`, `paid_amount`, or `support_amount` at the root or under `data`. The selected gross amount must exactly equal the CGS billed amount; `net_amount` is post-deduction proceeds and is never used to settle. The accepted event stores the matched billed amount for the database settlement guard while retaining provider figures in its audit summary. Missing/invalid identity, reference, or gross amount is not settled. Amount/currency mismatches, missing payments, already-processed orders, expiry, and changed-body reuse of a transaction ID are recorded/rejected without a new paid transition. A dashboard `Send Webhook Test` is only a synthetic delivery check: the documented `test-…` transaction ID without a CGS reference is acknowledged with HTTP 200, `accepted:false`, and `reason_code: trakteer_test_event`; this does not prove that a payment was settled.

An optional trusted settlement adapter may continue to send normalized events with `X-Trakteer-Signature: sha256=<64 hex chars>`, signing the exact raw JSON body with its separately configured HMAC secret. Supported event types are `payment.verified`, `tip.verified`, and `donation.settled`; this is not a header sent by Trakteer and is not required for native ingress. Adapter events must state currency explicitly and provide gross `price` or, if absent, one of the supported aliases `amount`, `paid_amount`, or `support_amount`, exactly matching the CGS billed amount; `net_amount` is retained for audit only.

### Outgoing app webhook — `CGS Payment Hub → application`

Each application has an app-specific prefix, API credential, destination webhook URL, and `whSecret`. The Worker sends `POST` with stable `X-CGS-Event-Id`, unique `X-CGS-Delivery-Id`, `X-CGS-Timestamp`, and:

```text
X-CGS-Signature: sha256=HMAC_SHA256(whSecret, timestamp + "." + raw_body)
```

The payload distinguishes `amount` (actual amount charged) from `requested_amount` (before explicit rounding). For current Trakteer-backed payments, `provider` identifies the integration/orchestration (`trakteer`); `payment_method` and `gateway` identify the selected method and partner gateway (for example, `qris` and `midtrans`). Older stored payments may omit those optional fields. Receivers should compare signatures in constant time, enforce a short timestamp tolerance, and deduplicate event IDs. The Trakteer ingress token, optional adapter secret, and per-app `whSecret` are different credentials.

## Proof beyond QRIS

The public `GET /api/v1/payment-methods` endpoint is the live, unauthenticated source of truth. The dashboard overview also presents this feed without requiring an admin key, refreshes it every minute, and labels non-QRIS entries; if the endpoint fails, the UI shows that failure rather than substituting a hard-coded list. The endpoint returns only methods the upstream currently marks available and that route through Xendit or Midtrans; availability can change and it must be checked at the time of checkout:

For public Support Developers, the Worker offers only upstream-available QRIS, known e-wallet IDs, and bank-transfer/virtual-account methods routed through the implemented Xendit/Midtrans session flow. The page shows each method's brand mark and applicable fields (for example, OVO phone); its method/unit limits are checked again on the server. QRIS stays inline. If `MIDTRANS_SNAP_CLIENT_KEY` is configured with a matching public key for the Trakteer-backed production merchant, exact Midtrans Snap tokens may open through the official Snap.js popup on the tokenized CGS checkout. Otherwise, non-QR methods retain the safe handoff to exact HTTPS Xendit/Midtrans hosts or the strict Trakteer `/payment-status/{order_id}` route. The key is public and is returned only alongside the matching token on that tokenized Support checkout; never configure a Midtrans server key in this variable. Popup callbacks do not mark payments paid—only an authenticated webhook can do so. CGS does not scrape provider pages or expose unstructured account/VA data. Unsupported gateways, unknown method families, unsafe URLs, and sessions without a QR or approved destination fail closed. Public support intents use a dedicated D1 system application, the exact creator ID for `@lanteraku`, server-side creation, same-origin checks, idempotency, and a per-IP rate limit. The maximum is 20 creator units per transaction. Applying migration `0006_public_support_checkout.sql` is required before deploying the support-payment endpoint.

```sh
curl --fail-with-body --silent https://pay.cgs.my.id/api/v1/payment-methods \
  | jq -r '.data[] | select(.id != "qris") | [.id, .label, .gateway] | @tsv'
```

Use the exact `id` returned there as `payment_method`—do not assume a non-QRIS method is currently enabled. The checkout supports inline QR, an official Midtrans Snap popup when its matching public client key is configured for public Support, or an explicit link to a session on the exact Xendit/Midtrans gateway hosts above. A method listing alone is not proof of a ready checkout; `provider_checkout_ready: true` means CGS received a safe QR or approved checkout destination, not that a customer paid.

To enable the Support Snap popup, configure the Trakteer/Midtrans merchant's matching **public** production client key as the Worker variable `MIDTRANS_SNAP_CLIENT_KEY`. This variable is exposed to the browser only with the matching token on the one-time tokenized Support checkout. Do not use a server key. If the key is absent, invalid, or mismatched with the Snap URL environment, CGS keeps the validated new-tab checkout fallback.

**Partner scope is narrower than Trakteer's legal partner list.** The Trakteer terms you pointed to name Midtrans, Xendit, Flip, and iPay88, and say the list is not exhaustive. Your manual Trakteer checkout test also showed OVO/LinkAja can hand off into a Flip flow. That is useful evidence of a customer-facing downstream route, but it does not establish the method-feed entry, session-creation request/response, safe checkout origin, CGS reference propagation, or authenticated settlement behavior. This repository therefore continues to implement and allowlist only the verified Xendit and Midtrans flows; Flip/iPay88 are rejected by CGS until their Trakteer-mediated session and settlement contracts can be verified. CGS does not guess or call a `/pay/flip/{method}` endpoint, and does not use Flip Direct API, which would bypass the shared Trakteer account. This is a CGS implementation boundary, not a claim that Trakteer lacks those partners.

Repository evidence is covered by automated fixtures: `tests/worker/trakteer-client.test.ts` exercises a non-QRIS GoPay/Midtrans Snap session; `tests/worker/trakteer.test.ts` validates its hosted URL; `tests/worker/payments-create.test.ts` verifies it can produce a CGS checkout without a QR; `tests/worker/payments-checkout.test.ts` checks that only an allowlisted gateway URL reaches the public checkout; and `tests/worker/trakteer-webhook.test.ts` verifies a confirmed GoPay payment carries the selected method/gateway into the app relay. These use synthetic upstream responses, not a live provider transaction or settlement claim. A public claim that a particular method completed payment should be backed by a current method-list response, a real ready checkout, and its authenticated accepted webhook/ledger event—with secrets and payer data redacted.

## API surface

### Application backend (application API key)

- `GET /api/v1/payment-methods` — unauthenticated, dynamic list of methods currently marked available by Trakteer and routed through Xendit or Midtrans. A listed method is not a guarantee of a ready checkout: create succeeds only when its session returns an inline QR or a URL on an exact allowlisted gateway host.
- `GET /api/v1/public/support/info` and `POST /api/v1/public/support/payments` — first-party Support Developers endpoints for fixed creator `@lanteraku`; the info route lists currently available, supported QRIS/e-wallet/bank-transfer/virtual-account methods with method-specific required fields and unit ranges. The same-origin POST accepts only the selected method and fields it requires, enforces whole units and a 20-unit ceiling, requires an `Idempotency-Key`, and is rate-limited per Cloudflare client IP. It returns an internal CGS checkout URL; the checkout may show QR or an allowlisted HTTPS handoff. Migration `0006_public_support_checkout.sql` must be applied first.
- `POST /api/v1/public/reports` — same-origin, server-side proxy to WNR Central Report Relay. Accepts only `bug`, `error`, `crash`, `feature_request`, `security`, `performance`, or `other`, plus a title, description, optional version, and platform. It sets `X-App-ID` from `LAPORAN_APP_ID`, reads `X-App-Key` from the `LAPORAN_APIKEY` Worker secret, forwards the caller's `Idempotency-Key`, limits submissions per client IP, and never accepts a repository selector. Migration `0007_public_report_rate_limits.sql` is required.
- `POST /api/v1/payments/create` (also `POST /api/v1/intents`) — create a pending payment and CGS checkout URL; requires `Idempotency-Key`, retained for 48 hours. Reuse the same key and payload for retries in that window; after expiry the key may be treated as new, while each non-null `external_reference` remains unique per app. Supports explicit `rounding: "up"` and HTTPS public `return_url`.
- `GET /api/v1/payments` — list the authenticated app's payments; optional `limit` and `status` filters.
- `GET /api/v1/payments/{payment_id}` — retrieve one app-owned payment.
- `GET /api/v1/orders/{order_id}/status` — retrieve app-owned order status, including `return_url`.
- `GET /api/v1/checkout/{checkout_token}` — public, token-scoped checkout status and validated QR or partner-gateway instructions.

### Admin (header `X-Admin-Key`, or same-origin session cookie plus `X-CGS-Admin-Session: 1`)

- `POST /api/v1/admin/session` — validate the admin key and issue an 8-hour browser session cookie.
- `GET /api/v1/admin/session` — validate the current session; `DELETE` clears its browser cookie.
- `GET /api/v1/admin/overview`
- `GET|POST /api/v1/admin/applications` — create an app with a unique 2–5 character prefix, required HTTPS webhook URL, and optional public HTTPS website URL for automatic checkout-icon discovery; new endpoints start `UNVERIFIED` regardless of `ACTIVE` lifecycle status, and credentials are returned once.
- `PUT /api/v1/admin/applications/{app_id}` — update application details (including the optional website URL) or suspend/reactivate it; changing webhook URL invalidates its test result.
- `POST /api/v1/admin/applications/{app_id}/webhook-verification` — send a signed non-payment `webhook.test` challenge and store the endpoint result/error.
- `DELETE /api/v1/admin/applications/{app_id}` — permanently delete only a `SUSPENDED` app with no order, payment, or relay history; used apps must remain suspended to preserve the ledger.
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
