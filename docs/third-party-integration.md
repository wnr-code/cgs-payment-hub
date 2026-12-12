# CGS Payment Hub — Audit Fitur & Panduan Integrasi

Panduan ini merangkum perilaku yang ditemukan di source code, cara aplikasi pihak ketiga membuat pembayaran dan menerima callback, serta cara memasang dashboard sebagai PWA/TWA. Secret asli tidak pernah dicantumkan di dokumentasi.

> **Batas audit:** ini audit source code branch kerja, bukan audit keamanan independen atau bukti bahwa seluruh alur sudah diuji terhadap transaksi live Trakteer. CGS mengelola sendiri client checkout terbatas di `src/worker/trakteer-client.ts` dan tidak lagi bergantung pada paket `@fomnn/trakteer`; endpoint/payload yang dipanggil tetap unofficial dan tidak terdokumentasi resmi, sehingga dapat berubah.

## 1. Ringkasan sistem

CGS Payment Hub adalah Worker Cloudflare dengan D1 sebagai ledger. Hub menerima intent dari backend aplikasi, membuat sesi pembayaran Trakteer, menampilkan checkout di domain CGS, mengonfirmasi pembayaran melalui webhook native Trakteer, lalu mengirim event bertanda tangan ke webhook aplikasi.

Alur utama:

```text
Backend aplikasi → API CGS → Trakteer
Pelanggan → https://pay.cgs.my.id/checkout/{token}
Trakteer → webhook native terautentikasi → D1: PAID
D1 outbox → webhook aplikasi bertanda tangan HMAC-SHA256
```

> **Batas implementasi:** aplikasi memiliki nama, prefix, API key, URL webhook, dan `whSecret` masing-masing. URL situs publik opsional dapat dipakai CGS untuk menemukan ikon situs yang didukung dan menampilkannya lewat proxy/cache same-origin; tanpa URL atau ikon yang valid, checkout menampilkan inisial aplikasi. Tidak ada unggah gambar manual. Brand/domain checkout tetap milik CGS dan satu konfigurasi Trakteer utama dipakai bersama. Tema/domain checkout per aplikasi, akun provider per aplikasi, dan portal tenant mandiri belum tersedia; sistem ini bukan white-label penuh. Detailnya ada di [ringkasan platform](cgs-pay-platform-overview.md).

API key aplikasi hanya untuk backend server-to-server. Jangan taruh API key atau `whSecret` di browser, PWA, APK, atau repository publik.

## 2. Fitur yang saat ini ada dan fungsinya

### Dashboard Admin PWA

| Modul | Fungsi yang tersedia |
|---|---|
| **Bridge / Overview** | Ringkasan jumlah pembayaran, total nominal `PAID`, pending, status Trakteer, dan beberapa delivery terbaru. |
| **Mutasi** | Riwayat payment lintas aplikasi dengan filter status. Menampilkan requested amount bila berbeda dari amount yang ditagih. |
| **Daftar App** | Membuat aplikasi dengan nama, slug, prefix korelasi 2–5 karakter, URL webhook HTTPS publik, dan URL situs publik opsional untuk penemuan ikon checkout. API key serta `whSecret` ditampilkan sekali saat aplikasi dibuat. |
| **Aplikasi** | Mengubah konfigurasi, prefix, URL webhook, deskripsi, URL situs publik opsional, dan status `ACTIVE`/`SUSPENDED`. Ikon checkout diambil otomatis dengan batas keamanan dan fallback inisial; file gambar tidak diunggah. Aplikasi harus ditangguhkan sebelum dihapus; penghapusan permanen hanya diizinkan jika belum memiliki order, payment, atau delivery. Riwayat aplikasi yang pernah digunakan dipertahankan; nonaktifkan dengan status `SUSPENDED`. Tidak ada API publik untuk tenant mengubah aplikasi sendiri. |
| **Relay** | Memantau status `PENDING`, `IN_FLIGHT`, `DELIVERED`, `DEAD`; admin dapat memasukkan delivery non-`IN_FLIGHT` kembali ke antrean. |
| **Trakteer Connector** | Mengatur Creator user ID, token native `X-Webhook-Token`, serta secret HMAC adapter opsional. Secret fallback disimpan terenkripsi; nilainya tidak ditampilkan kembali. |
| **Audit Logs** | Membaca payment events masuk dan log perubahan/hasil sistem dari D1; raw payload dan secret tidak ditampilkan. |
| **API Docs** | Referensi endpoint, contoh request, panduan callback bertanda tangan, dan instalasi PWA/TWA. |
| **Laporan Bug/Error** | Form publik kategori bug, error, crash, feature request, security, performance, atau other. Worker meneruskan laporan ke WNR Central Report Relay; app key tetap server-side dan browser tidak dapat memilih repository. |
| **Settings** | Melihat kesehatan binding D1 dan status konfigurasi runtime/secret tanpa menampilkan nilai secret. |

Koneksi dashboard memakai admin key hanya saat autentikasi awal. Worker menerbitkan sesi cookie host-only `HttpOnly`, `Secure`, `SameSite=Strict` selama 8 jam; raw admin key tidak disimpan di `localStorage`.

### Pembayaran, checkout, dan settlement

- Aplikasi terautentikasi membuat payment intent IDR dan menerima CGS checkout URL.
- `Idempotency-Key` wajib dan disimpan selama 48 jam sejak dibuat. Dalam jendela itu, key + payload sama mengembalikan intent yang sama, sedangkan payload berbeda menghasilkan konflik. Setelah expiry, key dapat dipakai untuk request baru; `external_reference` non-null tetap unik per app, jadi nilai lama tetap ditolak.
- Harga unit minimum dan langkah pembulatan mengikuti harga unit kreator Trakteer yang aktif, bukan angka tetap. Pembulatan ke atas harus diminta secara eksplisit dengan `rounding: "up"`; `requested_amount` dan amount tagihan disimpan terpisah.
- Pratinjau biaya hanya ditampilkan jika respons Trakteer mengembalikan metode dan nominal dasar yang sama dengan checkout; `estimated_fee` dihitung sebagai `total_price - amount`. Ini perkiraan, bukan jaminan biaya akhir. Untuk QRIS EMVCo yang memuat currency IDR, checksum valid, dan tag jumlah, `qr_amount` dibaca dari payload QR dan menjadi nominal utama checkout; pratinjau `total_price`/`estimated_fee` disembunyikan agar tidak disalahartikan sebagai nominal QR jika nilainya berbeda. Selisih terhadap gross `amount` ditampilkan terpisah, dan gross Trakteer tetap dipakai untuk pencocokan webhook. Jika nominal QR tidak dapat diverifikasi, checkout menandai estimasi sebagai perkiraan dan meminta pengguna memeriksa nominal di aplikasi pembayaran sebelum menyetujui.
- Lookup, profil unit, token CSRF, QR, dan pratinjau biaya boleh dicoba ulang satu kali untuk kegagalan sementara; `Retry-After` dibatasi maksimum satu detik. POST pembuat sesi tidak diulang otomatis pada timeout/network error karena Trakteer mungkin sudah membuat order; hanya penolakan token CSRF `403`/`419` yang mendapat satu refresh dan retry.
- Checkout pelanggan bersifat publik, token-scoped, dan tetap terbuka di `pay.cgs.my.id`. Instruksi QR ditampilkan inline bila tersedia. Untuk Support Developers, URL Snap Midtrans harus berupa rute redirection exact pada host resmi dan dibuka hanya setelah klik bayar sebagai jendela popup browser—tanpa client key, Snap.js, atau handoff otomatis ke tab baru; popup yang diblokir harus diizinkan lalu dicoba lagi. Handoff Xendit dan rute gateway non-Snap yang didukung tetap memakai tombol HTTPS dengan `noopener`, `noreferrer`, dan tanpa referrer. URL halaman status Trakteer, short link, serta host lain tidak dikirim ke browser kecuali rute status Trakteer yang dibatasi khusus untuk Support. Jika tidak ada QR atau tujuan gateway terverifikasi, pembuatan payment gagal aman. Ikon aplikasi tetap same-origin, opsional, dan memakai fallback inisial bila tidak tersedia.
- Payment normal kedaluwarsa setelah 30 menit. Cron memproses payment pending yang kedaluwarsa.
- Status `PAID` tidak dapat ditentukan oleh frontend pelanggan. Hanya event provider terautentikasi yang lolos idempotensi, referensi, amount/currency, expiry, dan status pending yang dapat menyelesaikan payment.

### Webhook dan retry

- **Ingress:** Trakteer → CGS memakai header native `X-Webhook-Token`. Kontrak yang didokumentasikan Trakteer ada di [Panduan Webhook resmi](https://help.trakteer.id/help-center/articles/70/panduan-webhook): payload tip memakai `transaction_id`, `type`, `created_at`, `supporter_message`, `price` (total harga unit), dan `net_amount` (hasil bersih setelah potongan). Contoh resmi tidak menyertakan `currency` atau `status`; untuk webhook native yang terautentikasi, CGS menganggap mata uangnya IDR dan menggunakan `created_at` jika `paid_at` tidak ada.
- Settlement memprioritaskan nominal gross `price`; bila tidak ada, parser menerima alias `amount`, `paid_amount`, atau `support_amount` pada root atau di dalam `data`. Nilai gross terpilih harus sama persis dengan tagihan. `net_amount` hanya disimpan untuk audit karena dokumentasi Trakteer mendefinisikannya sebagai nilai setelah potongan; CGS tidak memberi toleransi nominal.
- Tombol **Send Webhook Test** mengirim event sintetis (contoh resmi memakai `transaction_id` berawalan `test-`), bukan pembayaran CGS. CGS membalas HTTP 200 dengan `accepted:false`, `disposition: EVENT_IGNORED`, dan `reason_code: trakteer_test_event`; artinya delivery diterima tetapi tidak ada payment yang disettlement. Event autentik lain yang tidak membawa referensi CGS mendapat `payment_reference_required`. Trakteer menyatakan respons HTTP `>=300` dianggap gagal, dicoba ulang hingga tiga kali, lalu webhook dapat dimatikan.
- Lookup metode, harga unit kreator, pembuatan sesi, pembacaan QR inline, validasi URL gateway, dan pratinjau biaya dilakukan oleh client internal `src/worker/trakteer-client.ts`/adapter CGS dengan `fetch` bawaan Worker dan cache lokal; tidak ada import atau dependency paket `@fomnn/trakteer`. Client ini hanya mencakup alur yang digunakan CGS, bukan seluruh API paket komunitas. Implementasi lokal tetap berbicara dengan endpoint web Trakteer yang tidak terdokumentasi resmi dan dapat berubah; jangan menganggapnya kontrak resmi Trakteer. Catatan MIT dan provenance historis ada di `licenses/fomnn-trakteer-MIT.txt`.
- **Egress:** CGS → aplikasi memakai `X-CGS-Signature` dengan `whSecret` khusus aplikasi.
- Callback disimpan di D1 outbox. Retry menggunakan exponential backoff dari 60 detik, dibatasi maksimum 6 jam dan 10 attempt; request redirect tidak diikuti dan timeout 8 detik.
- Cron `* * * * *` memproses delivery jatuh tempo (maksimum 20 per jadwal). Request eligible juga dapat memicu maintenance sebagai fallback.
- Delivery at-least-once: penerima harus mendeduplikasi `X-CGS-Event-Id` secara persisten.

### PWA, TWA, dan security controls

- Web app menggunakan manifest standalone dan service worker yang menyimpan shell/aset statis saja. API, checkout bertoken, health, dan Digital Asset Links tidak disajikan dari cache offline.
- `GET /.well-known/assetlinks.json` tersedia. Respons masih `[]` sampai package name Android dan fingerprint sertifikat resmi disetel.
- API response memakai `no-store`; file statis mendapat security headers/CSP.
- API key aplikasi di-hash di D1; secret webhook/Trakteer fallback dienkripsi; checkout token yang disimpan di D1 hanya berupa hash.
- `LAPORAN_APIKEY` untuk WNR Central Report Relay dibaca oleh Worker dan hanya dikirim sebagai header server-to-server; `LAPORAN_APP_ID` dibaca dari konfigurasi Worker. Nilai keduanya tidak pernah dimasukkan ke HTML/JavaScript. Endpoint report memvalidasi kategori/field, membatasi origin dan rate, memakai host relay tetap, serta menolak redirect upstream.
- Permintaan callback ke URL aplikasi harus menggunakan HTTPS publik. Browser hanya menampilkan link checkout pada host gateway yang exact dan sudah di-allowlist saat pelanggan mengkliknya; fetch client Trakteer internal mengikuti redirect secara manual dan dibatasi host allowlist untuk mengurangi risiko SSRF.

### Peta source code yang diaudit

| File | Tanggung jawab |
|---|---|
| `src/worker/index.ts` | Routing API/asset, security wrapper, Cron, dan request-driven maintenance fallback. |
| `src/worker/payments.ts` | Auth aplikasi, idempotensi, validasi input, create payment, checkout/status, dan payment listing. |
| `src/worker/trakteer.ts` | Validasi metode/nominal, pembulatan unit, aturan redirect/host allowlist, dan translasi error provider. |
| `src/worker/trakteer-client.ts` | Client internal tanpa package SDK: lookup metode/unit, CSRF, sesi pembayaran, QR opsional, fee preview, timeout, dan parsing respons. |
| `src/worker/webhooks.ts` | Auth ingress, normalisasi payload, deduplikasi transaction, exact match, transisi `PAID`, audit, dan enqueue relay. |
| `src/worker/outbox.ts` | Lease, HMAC relay, timeout, backoff/retry, expiry payment, dan scheduled delivery. |
| `src/worker/reports.ts` | Validasi dan rate limit laporan, proxy server-side ke WNR Central Report Relay, serta cleanup window. |
| `src/worker/admin.ts`, `src/worker/auth.ts` | API admin, app/connector management, admin key/session, overview, ledger, dan audit query. |
| `src/client/App.tsx`, `src/client/styles.css` | Admin PWA modules, API Docs, responsive UI, dashboard session behavior. |
| `src/client/BugReport.tsx`, `src/client/report.css`, `report.html` | Form publik kategori bug/error yang memakai endpoint proxy same-origin. |
| `public/manifest.webmanifest`, `public/service-worker.js`, `src/worker/assetlinks.ts` | PWA manifest/cache policy dan Digital Asset Links untuk TWA. |
| `src/worker/application-icon.ts` | Automatic same-origin app-icon discovery/proxy, response size/type/redirect restrictions, and edge cache. |
| `migrations/0001`–`0007` | D1 tables, idempotency, provider events, audit/outbox, settlement guards, checkout, application prefixes/website URL, webhook verification, and public support/report rate limits. |

### Fitur lanjutan yang belum tersedia

- Belum ada Login/Register tenant/pihak ketiga atau dasbor tenant terpisah. Saat ini admin CGS yang mendaftarkan aplikasi dan membagikan kredensial server-side.
- Belum ada dashboard owner/tenant dengan role-based access, approval tenant, anggota/operator, ataupun self-service credential management.
- Skema white-label `1 credit = Rp500`, deposit/top-up tenant, ledger saldo, dan pendebitan credit belum diimplementasikan.
- Repository ini tidak berisi proyek Android native/TWA atau APK rilis. TWA dapat dibangun terpisah setelah konfigurasi Digital Asset Links resmi tersedia.

Rancangan fitur lanjutan dicatat pada [`feature-flow-reference-white-label.md`](feature-flow-reference-white-label.md). Jangan menganggap bagian rancangan sebagai fitur aktif.

## 3. Onboarding aplikasi pihak ketiga saat ini

1. Pemilik CGS mendaftarkan aplikasi di admin **Daftar App**: nama, prefix unik 2–5 karakter, endpoint webhook HTTPS publik, dan bila diinginkan URL situs publik HTTPS untuk ikon checkout. URL situs boleh dikosongkan; checkout akan memakai inisial aplikasi.
2. Simpan API key (`cgs_live_…`) di secret manager backend aplikasi dan `whSecret` di konfigurasi server penerima webhook. Keduanya ditampilkan satu kali; jika hilang, source code saat ini tidak menyediakan tombol untuk melihat ulang secret.
3. Jangan mengirim API key ke frontend/browser. Backend aplikasi berkomunikasi dengan API CGS memakai TLS.
4. Endpoint webhook aplikasi harus dapat menerima `POST application/json`, memverifikasi HMAC, dan mendeduplikasi event.
5. Gunakan `GET /api/v1/payment-methods` untuk membaca metode yang sedang tersedia sebelum menampilkan pilihan ke pelanggan.

## 4. API aplikasi

Base URL production: `https://pay.cgs.my.id`.

### Autentikasi

Untuk endpoint aplikasi, gunakan API key server-side melalui header:

```http
Authorization: Bearer <CGS_APP_API_KEY>
```

Worker juga menerima `X-API-Key`/`X-Admin-Key`, tetapi contoh integrasi aplikasi di bawah menggunakan Bearer. Jangan menggunakan admin key untuk aplikasi pihak ketiga.

### 4.1 Ambil metode pembayaran

```bash
curl --fail-with-body https://pay.cgs.my.id/api/v1/payment-methods
```

Respons berbentuk `{ "data": [...] }`; daftar metode dapat berubah mengikuti status Trakteer. Gunakan `id` dari respons, jangan mengandalkan metode hard-coded selain sebagai fallback UI.

### 4.2 Buat payment dan checkout

Endpoint `POST /api/v1/payments/create` (alias `POST /api/v1/intents`). Header `Idempotency-Key` wajib, panjang 8–128 karakter ASCII tanpa spasi. Gunakan key stabil dan unik per order bisnis; record key dipertahankan 48 jam, dan retry dengan key/payload sama hanya mengembalikan intent lama dalam jendela itu. Sesudahnya, reuse dapat membuat request baru, tetapi `external_reference` non-null tetap unik per app.

```bash
curl --fail-with-body -X POST https://pay.cgs.my.id/api/v1/payments/create \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>' \
  -H 'Idempotency-Key: order-INV-2026-0042' \
  -H 'Content-Type: application/json' \
  -d '{
    "amount": 15000,
    "currency": "IDR",
    "payment_method": "<ID_METODE_DARI_GET_PAYMENT_METHODS>",
    "external_reference": "INV-2026-0042",
    "description": "Pesanan INV-2026-0042",
    "return_url": "https://merchant.example.com/payment/return"
  }'
```

Body `app_id` (`application_id` alias juga diterima) tidak wajib karena aplikasi ditentukan oleh API key. Jika dikirim, nilainya harus sama dengan app yang memiliki key.

| Field | Syarat dan fungsi |
|---|---|
| `amount` | Wajib: integer IDR positif, maksimum input Rp10.000.000. Nilai akhir setelah pembulatan juga tidak boleh melewati batas. |
| `currency` | Opsional; saat ini hanya `IDR` (default `IDR`). |
| `payment_method` | Opsional, default `qris`; gunakan ID dari `GET /api/v1/payment-methods`. Alias `method` diterima, tetapi jangan kirim dua nilai yang berbeda. |
| `rounding` | Opsional; satu-satunya nilai yang didukung adalah `up`. Gunakan hanya setelah pelanggan menyetujui nominal tagihan akhir. |
| `external_reference` | Opsional, maksimal 128 karakter; alias `client_reference_id` diterima. Harus unik untuk satu app. |
| `description` | Opsional, maksimal 250 karakter. |
| `return_url` | Opsional, maksimal 2.048 karakter; harus HTTPS dengan hostname publik. Ini hanya tujuan kembali setelah status dikonfirmasi, bukan bukti pembayaran. |
| `metadata` | Opsional objek JSON, maksimal 4 KB; jangan masukkan secret atau data pribadi yang tidak diperlukan. |
| `phone` / `cashtag` | Hanya untuk metode tertentu: nomor `08…` untuk OVO/LinkAja dan cashtag untuk Jenius. Ikuti error validasi provider. |

Jika nominal perlu dibulatkan ke unit kreator aktif dan pelanggan menyetujui nominal akhir, kirim `rounding: "up"` secara eksplisit. Contoh angka Rp1.500 menjadi Rp2.000 hanya berlaku jika unit kreator Rp1.000; harga unit lain menghasilkan pembulatan/minimum yang berbeda. Selalu tampilkan `requested_amount` dan `amount` dari respons kepada pengguna.

Respons sukses normal `201` berisi `payment_id`, `order_id`, `reference_code`, `amount`, `requested_amount`, `status`, `expires_at`, `payment_instructions`, `checkout_token`, dan `checkout_url` CGS. `payment_instructions` memuat `payment_method`/`gateway` serta salah satu instruksi aman: `qr_string` inline atau `checkout_url` partner (null kecuali host exact terverifikasi). Untuk QRIS yang payload EMVCo-nya dapat diverifikasi, `qr_amount` adalah jumlah yang tertanam di QR dan diutamakan pada halaman checkout; nilai ini tidak menggantikan gross `amount` untuk settlement/webhook. `provider_checkout_ready: true` hanya berarti salah satu instruksi tersebut tersedia, bukan berarti pembayaran sudah selesai. Jika fee preview cocok dengan metode serta amount, instruksi juga memuat `total_price` dan `estimated_fee`; keduanya hanya perkiraan. Bila `qr_amount` tersedia, halaman checkout tidak menampilkan nilai preview tersebut sebagai total QR dan hanya menampilkan selisih QR terhadap gross transaksi. Dalam kondisi intent sebelumnya sedang menyelesaikan sesi provider, respons dapat `202`; polling intent/order menggunakan ID yang sama. Arahkan pelanggan ke URL checkout CGS, bukan langsung ke Trakteer atau URL buatan integrator.

### 4.3 Cek status dan daftar transaksi aplikasi

```bash
# Satu payment
curl --fail-with-body https://pay.cgs.my.id/api/v1/payments/pay_<payment-id> \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>'

# Status order
curl --fail-with-body https://pay.cgs.my.id/api/v1/orders/ord_<order-id>/status \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>'

# Riwayat aplikasi (limit 1–100; status opsional)
curl --fail-with-body 'https://pay.cgs.my.id/api/v1/payments?limit=50&status=PAID' \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>'
```

Urutan yang disarankan: simpan `payment_id`/`order_id` pada order merchant, arahkan pelanggan ke `checkout_url`, lalu gunakan webhook sebagai notifikasi cepat dan endpoint status sebagai rekonsiliasi. Jangan menganggap kembali ke `return_url` sebagai bukti pembayaran.

### Halaman laporan bug/error

Halaman publik tersedia pada `/report` (alias `/bug-report` dan `/laporan`). Browser mengirim form ke `POST /api/v1/public/reports` pada origin CGS; Worker meneruskan request ke WNR Central Report Relay di server-to-server dan memasang `X-App-ID` serta `X-App-Key`. Konfigurasikan `LAPORAN_APIKEY` sebagai Worker secret dan `LAPORAN_APP_ID` sebagai Worker secret yang berisi ID persis seperti aplikasi yang didaftarkan di relay. App ID memang bukan rahasia; nilai ini disimpan server-side dan diperiksa oleh workflow deploy. Jangan menambahkan app key ke Vite, HTML, JavaScript, query string, atau `localStorage`.

Kategori yang didukung: `bug`, `error`, `crash`, `feature_request`, `security`, `performance`, dan `other`. Request memerlukan `Idempotency-Key`; gunakan key yang sama ketika mengulang pengiriman laporan yang sama. Batas publik adalah lima submission per IP per 15 menit. Tujuan repository diputuskan oleh registry relay, bukan oleh form/browser. Jangan sertakan password, token, data pribadi, atau isi database pengguna. Migrasi D1 `0007_public_report_rate_limits.sql` harus diterapkan sebelum endpoint diaktifkan.

### 4.4 Contoh backend Node.js membuat payment

Contoh berikut berjalan di backend Node.js. Simpan `CGS_APP_API_KEY` pada environment/secret manager server, bukan di kode browser.

```js
const CGS_BASE_URL = 'https://pay.cgs.my.id';
const CGS_APP_API_KEY = process.env.CGS_APP_API_KEY;

export async function createCgsCheckout(order) {
  if (!CGS_APP_API_KEY) throw new Error('CGS_APP_API_KEY belum dikonfigurasi');

  // Stable per order: retry dengan key + payload yang sama dalam retensi 48 jam.
  const idempotencyKey = `order-${order.id}`;
  const response = await fetch(`${CGS_BASE_URL}/api/v1/payments/create`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${CGS_APP_API_KEY}`,
      'idempotency-key': idempotencyKey,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      amount: order.totalIdr,
      currency: 'IDR',
      payment_method: order.paymentMethod, // id dinamis dari GET /api/v1/payment-methods.
      external_reference: String(order.id),
      description: `Order ${order.id}`,
      return_url: 'https://merchant.example.com/payment/return',
      // Tambahkan rounding: 'up' hanya jika pelanggan menerima nominal pembulatan.
    }),
  });

  const body = await response.json();
  if (!response.ok) {
    const detail = body?.error?.message ?? `CGS API HTTP ${response.status}`;
    throw new Error(detail);
  }

  // Persist payment_id/order_id di database merchant sebelum mengembalikan URL.
  return {
    paymentId: body.payment_id,
    orderId: body.order_id,
    billedAmount: body.amount,
    requestedAmount: body.requested_amount,
    checkoutUrl: body.checkout_url,
    status: body.status,
  };
}
```

Idempotency key yang sama dengan body berbeda menghasilkan `409 idempotency_conflict`. Bila membuat payment dengan jumlah baru, gunakan key baru.

## 5. Callback keluar CGS → aplikasi

### Header dan payload

Hub mengirim header berikut:

```text
X-CGS-Event-Id: cgs_<event-id>
X-CGS-Delivery-Id: <delivery-id>
X-CGS-Timestamp: <unix-seconds>
X-CGS-Signature: sha256=<64-character-hex>
```

Contoh payload:

```json
{
  "id": "cgs_pevt_example",
  "event": "payment.paid",
  "data": {
    "payment_id": "pay_example",
    "order_id": "ord_example",
    "reference_code": "QRN-ABC123DEFG",
    "external_reference": "INV-2026-0042",
    "amount": 15000,
    "requested_amount": 15000,
    "currency": "IDR",
    "status": "PAID",
    "provider": "trakteer",
    "payment_method": "<ID_METODE_DARI_DAFTAR>",
    "gateway": "<xendit_atau_midtrans>",
    "provider_reference": "trx_example",
    "paid_at": "2026-12-10T07:00:00.000Z"
  }
}
```

Signature dihitung sebagai:

```text
hex(HMAC-SHA256(APP_WH_SECRET, X-CGS-Timestamp + "." + RAW_HTTP_BODY))
```

`X-CGS-Event-Id` stabil untuk event yang sama dan wajib dipakai untuk idempotensi bisnis. `X-CGS-Delivery-Id` menandai record delivery. Timestamp/signature dihitung ulang ketika callback dicoba ulang.

### Receiver Node.js / Express

Pasang raw-body handler sebelum middleware `express.json()` untuk route ini. Contoh `processEventOnce` mewakili transaksi database aplikasi; buat unique constraint pada `eventId` dan simpan marker serta perubahan bisnis dalam transaksi yang sama.

```js
import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';

const app = express();
const whSecret = process.env.CGS_WH_SECRET;
const MAX_CLOCK_SKEW_SECONDS = 300;

function verifyCgsSignature({ rawBody, timestamp, signatureHeader }) {
  if (!whSecret || !/^\d{10}$/.test(timestamp ?? '')) return false;
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds) || Math.abs(Date.now() / 1000 - seconds) > MAX_CLOCK_SKEW_SECONDS) return false;

  const suppliedHex = (signatureHeader ?? '').replace(/^sha256=/i, '');
  if (!/^[a-f0-9]{64}$/i.test(suppliedHex)) return false;
  const expected = createHmac('sha256', whSecret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest();
  const supplied = Buffer.from(suppliedHex, 'hex');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

app.post('/webhooks/cgs', express.raw({ type: 'application/json', limit: '64kb' }), async (req, res) => {
  const rawBody = req.body.toString('utf8');
  const timestamp = req.get('x-cgs-timestamp');
  const signature = req.get('x-cgs-signature');
  const eventId = req.get('x-cgs-event-id');

  if (!verifyCgsSignature({ rawBody, timestamp, signatureHeader: signature })) {
    return res.sendStatus(401);
  }
  if (!eventId || eventId.length > 200) return res.sendStatus(400);

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return res.sendStatus(400);
  }
  if (event?.id !== eventId) return res.sendStatus(400);

  // CGS endpoint verification is a signed, non-financial challenge.
  // Echo it without inserting an event or applying any business/payment change.
  if (event?.event === 'webhook.test') {
    const challenge = typeof event?.data?.challenge === 'string' ? event.data.challenge : '';
    if (!challenge || challenge.length > 200) return res.sendStatus(400);
    return res.status(200).json({
      event: 'webhook.test',
      challenge,
      message: 'Webhook test berhasil. Tidak ada pembayaran yang diproses.'
    });
  }

  if (event?.event !== 'payment.paid' || event?.data?.status !== 'PAID') {
    return res.sendStatus(400);
  }

  try {
    // Must atomically insert eventId with a unique constraint and apply the order update.
    // If eventId already exists, do nothing and acknowledge the duplicate.
    await processEventOnce(eventId, event.data);
    return res.sendStatus(204);
  } catch (error) {
    console.error('CGS webhook processing failed', error);
    // Non-2xx allows the Hub to retry. Make processing idempotent before returning success.
    return res.sendStatus(500);
  }
});

// Register JSON middleware after the raw webhook route.
app.use(express.json());
```

Jangan mempercayai event hanya karena JSON berisi `status: "PAID"`; verifikasi signature, timestamp, tipe event, dan idempotensi terlebih dahulu.

### Receiver PHP minimal

Contoh ini sengaja mengembalikan non-2xx sampai fungsi `processEventOnce()` diimplementasikan. Jangan balas `204` sebelum deduplikasi event dan update order dipersistenkan secara atomik.

```php
<?php
$rawBody = file_get_contents('php://input');
$secret = getenv('CGS_WH_SECRET');
$timestamp = $_SERVER['HTTP_X_CGS_TIMESTAMP'] ?? '';
$signature = $_SERVER['HTTP_X_CGS_SIGNATURE'] ?? '';
$eventId = $_SERVER['HTTP_X_CGS_EVENT_ID'] ?? '';

if (!$secret || !preg_match('/^\d{10}$/', $timestamp) ||
    abs(time() - (int)$timestamp) > 300 ||
    !preg_match('/^sha256=([a-f0-9]{64})$/i', $signature, $matches)) {
    http_response_code(401); exit;
}
$expected = hash_hmac('sha256', $timestamp . '.' . $rawBody, $secret);
if (!hash_equals($expected, $matches[1])) { http_response_code(401); exit; }

$event = json_decode($rawBody, true);
if (!is_array($event) || ($event['id'] ?? null) !== $eventId ||
    ($event['event'] ?? null) !== 'payment.paid' ||
    ($event['data']['status'] ?? null) !== 'PAID') {
    http_response_code(400); exit;
}

try {
    // Implement this function in your application. In one DB transaction, it must
    // insert $eventId with a UNIQUE constraint and update the order only for a new ID.
    processEventOnce($eventId, $event['data']);
    http_response_code(204);
} catch (Throwable $error) {
    // An unimplemented/failed handler must not acknowledge and lose the event.
    error_log('CGS webhook processing failed: ' . $error->getMessage());
    http_response_code(500);
}
```

## 6. Install website sebagai PWA

### Android Chrome

1. Pastikan domain menggunakan HTTPS dan buka `https://pay.cgs.my.id` di Chrome.
2. Tunggu halaman termuat, lalu buka menu `⋮` → **Install app**. Jika pilihan itu tidak muncul, pilih **Add to Home screen**.
3. Buka ikon CGS Payment Hub dari launcher. PWA memerlukan internet untuk login, data D1, API, checkout, dan transaksi; offline hanya menyimpan shell/aset statis.

### Desktop Chrome/Edge

Buka domain di browser yang mendukung PWA, pilih ikon **Install** pada address bar (atau menu browser → **Install CGS Payment Hub**).

### iPhone/iPad Safari

Buka domain di Safari → tombol **Share** → **Add to Home Screen**. Dukungan instalasi/perilaku background berbeda dengan Chrome Android; payment tetap memerlukan koneksi.

PWA menggunakan `public/manifest.webmanifest` dan `public/service-worker.js`. Tidak perlu APK untuk memasang website sebagai PWA.

## 7. Android APK dan TWA

### Kondisi repository saat ini

Repository ini **tidak memuat APK atau project Android native**. PWA dapat dipasang langsung dari website; untuk APK/TWA perlu membangun wrapper Android terpisah. TWA (Trusted Web Activity) membuka website HTTPS di layar penuh melalui browser terverifikasi—bukan mengubah Worker menjadi aplikasi native.

### Persiapan Digital Asset Links

TWA baru dianggap terverifikasi jika domain mengembalikan package name dan fingerprint sertifikat aplikasi yang benar:

1. Tentukan Android `applicationId` final, misalnya `id.merchant.app` (gunakan milik aplikasi Anda sendiri).
2. Buat/gunakan signing keystore rilis dan ambil SHA-256 fingerprint sertifikat yang benar. Jika APK didistribusikan lewat Google Play App Signing, gunakan fingerprint **app signing certificate** dari Play Console, bukan otomatis fingerprint upload key. Untuk debug/release yang berbeda, semua fingerprint yang diperlukan harus diberikan.
3. Atur variable Worker `TWA_ANDROID_PACKAGE_NAME` dan `TWA_ANDROID_SHA256_CERT_FINGERPRINTS` pada konfigurasi environment production. Fingerprint dipisah koma atau baris baru, dengan format `AA:BB:...` 32 pasangan hex.
4. Deploy Worker, lalu verifikasi `https://pay.cgs.my.id/.well-known/assetlinks.json` mengembalikan HTTP 200, `Content-Type: application/json`, package name, dan fingerprint yang tepat. Saat kedua variable belum diisi, endpoint sengaja menjawab `[]`; TWA akan fallback ke browser.

Jangan menebak package name atau fingerprint dan jangan menggunakan contoh berikut sebagai nilai produksi.

### Membuat APK TWA dengan Bubblewrap

Prasyarat: Node.js, Java JDK, Android SDK/platform-tools, serta keystore yang dikelola aman. Kerjakan wrapper dalam folder/project Android terpisah dari repository Worker ini.

```bash
npm install --global @bubblewrap/cli
bubblewrap init --manifest=https://pay.cgs.my.id/manifest.webmanifest
bubblewrap build
```

Ikuti prompt Bubblewrap untuk package/application ID, nama aplikasi, host, versi, icon, dan signing key. Simpan keystore serta password di tempat aman, bukan ke Git. Ambil file APK hasil build dari output tool, uji di perangkat Android, kemudian distribusikan hanya dari kanal resmi/tepercaya. Untuk instalasi uji via Android Debug Bridge:

```bash
adb install -r path/to/your-release.apk
```

Untuk memasang APK yang didistribusikan langsung ke perangkat: unduh dari sumber resmi, izinkan **Install unknown apps** hanya untuk aplikasi pengunduh/file manager yang digunakan, buka APK, lalu konfirmasi instalasi. Cabut izin tersebut setelah pemasangan bila tidak dibutuhkan. Jangan menginstal APK yang signature atau asalnya tidak dapat diverifikasi.

Jika digital asset links belum cocok dengan APK yang di-sign, TWA dapat membuka sebagai browser biasa atau menampilkan fallback; perbaiki package/fingerprint dan deploy association sebelum merilis.

## 8. Error umum dan checklist integrasi

| Kondisi | Makna/tindakan |
|---|---|
| `401 unauthorized` | API key salah, dicabut, atau bukan milik aplikasi aktif. Pastikan key dipakai dari backend dan app belum `SUSPENDED`. |
| `400 amount_requires_rounding` | Nominal tidak sesuai unit Trakteer; gunakan amount yang valid atau minta `rounding: "up"` setelah menyetujui nominal akhir. |
| `409 idempotency_conflict` | Idempotency key dipakai dengan payload berbeda; gunakan key baru untuk order/nominal baru. |
| `400 unsupported_payment_method` | Metode berubah/tidak tersedia; refresh `GET /api/v1/payment-methods`. |
| `502/503/504 trakteer_*` | Kegagalan terjadi pada jalur CGS → Trakteer. `message` menyebut tahap yang gagal (misalnya daftar metode, profil/harga kreator, atau pembuatan sesi); kode membedakan timeout, respons tak sesuai format, HTTP upstream, dan blokir Cloudflare. Sertakan `request_id` saat melapor ke admin CGS; jangan tandai order paid. |
| Webhook menerima `AMOUNT_MISMATCH` | Reference/payment ditemukan tetapi tidak ada field nominal yang sama persis. Cek payload resmi dan konfigurasi biaya Trakteer. |
| Webhook berulang | Normal untuk sistem retry; proses `X-CGS-Event-Id` sekali saja dan balas 2xx setelah duplikasi aman. |

Checklist sebelum production:

- [ ] API key dan `whSecret` berada di secret manager server-side.
- [ ] `Idempotency-Key` stabil untuk retry order yang sama.
- [ ] `return_url` dan webhook URL HTTPS publik.
- [ ] Status payment dikonfirmasi dari API/webhook, bukan redirect atau browser.
- [ ] HMAC diverifikasi pada raw body dengan timestamp; event ID punya unique constraint.
- [ ] Duplikat callback mendapat 2xx setelah aman; kegagalan sementara mendapat non-2xx agar retry.
- [ ] Uji satu transaksi kecil di environment yang disetujui sebelum mengandalkan callback live.
- [ ] Jangan menganggap fitur tenant login/credit tersedia sampai diimplementasikan dan dirilis.
