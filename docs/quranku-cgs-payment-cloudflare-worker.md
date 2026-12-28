# Panduan Integrasi CGS Pay ↔ QuranKu (Cloudflare Workers + D1)

Panduan ini berada di repository **CGS Payment Hub** dan menjelaskan integrasi dengan aplikasi QuranKu yang source-nya berada di repository terpisah, [`wnr-code/quran-cgs`](https://github.com/wnr-code/quran-cgs). Ini bukan instruksi untuk mengubah satu repo lalu menganggap keduanya ikut ter-deploy.

- **CGS Payment Hub (`wnr-code/cgs-payment-hub`)** memiliki API pembayaran, admin, D1 `paycgs-hub`, relay callback bertanda tangan, dan tes endpoint `webhook.test`.
- **QuranKu (`wnr-code/quran-cgs`)** memiliki halaman INFAQ, Worker, D1 `quran`, penyimpanan secret, dan penerima callback. Perubahan kode, migrasi D1, pengujian, dan deployment QuranKu dilakukan di repo serta workflow QuranKu sendiri.

Panduan ini khusus untuk source QuranKu yang memakai Cloudflare Worker dan D1—bukan contoh Node.js/Express. Contoh implementasi di bawah mengacu ke snapshot branch `main` repo QuranKu pada commit [`17c46f8de8e2065e0c43584ea43325ae36b4d8f0`](https://github.com/wnr-code/quran-cgs/commit/17c46f8de8e2065e0c43584ea43325ae36b4d8f0); periksa source QuranKu terbaru sebelum menerapkan contoh. Rumus fingerprint `/api/cgs/diag` diverifikasi terpisah pada source commit [`054c26074c3cf62a60341f5e2ebd25326ba3e051`](https://github.com/wnr-code/quran-cgs/commit/054c26074c3cf62a60341f5e2ebd25326ba3e051); ini tidak membuktikan Worker production menjalankan commit tersebut.

> **Cakupan dan urutan:** panduan ini untuk migrasi dari checkout Trakteer langsung di QuranKu ke checkout CGS Pay. Gunakan aplikasi QuranKu yang **sudah terdaftar** di CGS Pay; jangan membuat app duplikat. Terapkan kode, secrets, dan skema D1 QuranKu di repo `quran-cgs`, uji lokal, lalu deploy Worker QuranKu melalui proses rilis QuranKu. Setelah callback route tersedia, simpan URL-nya pada aplikasi di admin CGS Pay dan jalankan Tes webhook. Sesudah challenge lulus, uji API/checkout dan lakukan transaksi terkontrol sebelum cutover. CGS Pay dan QuranKu adalah dua deployment terpisah.
>
> QuranKu harus memuat metode terbaru dari `GET /api/v1/payment-methods` melalui Worker-nya dan mengirim `id` metode pilihan—jangan mengunci UI ke QRIS atau menganggap metode selalu tersedia. Source QuranKu yang dirujuk membuka Trakteer di dalam `iframe`; halaman aktif tidak memakai klien `/api/infaq/*` lama, meskipun rute lama masih ada. Pertahankan jalur lama sementara untuk transaksi yang masih berjalan/rollback, lalu matikan setelah cutover dan masa transisi selesai.

> **Keamanan:** `CGS_APP_API_KEY` dan `CGS_WH_SECRET` adalah rahasia di Worker QuranKu. Jangan pernah memasukkannya ke Vite/browser, `localStorage`, APK, `wrangler.toml`, repo publik, URL, atau log. Jangan mengirim migrasi D1 QuranKu ke database CGS `paycgs-hub`, atau sebaliknya.

## 1. Flow lintas-repo

```text
REPO QURANKU: wnr-code/quran-cgs                  REPO CGS PAY: wnr-code/cgs-payment-hub

Halaman INFAQ → Worker QuranKu
  ├─ GET /api/cgs/payment-methods ───────────────> GET /api/v1/payment-methods
  └─ POST /api/cgs/infaq/create ── API key ─────> POST /api/v1/payments/create
       └─ simpan attempt di D1 quran                    │
            └─ browser membuka checkout_url <──────────┘

CGS Pay ── HMAC payment.paid ──> /api/cgs/webhook pada Worker QuranKu
  └─ QuranKu verifikasi raw body dan korelasi payment/order/nominal
       └─ D1 quran: attempt PAID + donasi anonim
            └─ /api/cgs/infaq/status dan Papan Kebaikan membaca status lokal

Tes endpoint dari admin CGS Pay ── HMAC webhook.test ──> route callback QuranKu
  └─ QuranKu echo event + challenge; tanpa menulis payment/donasi
```

Render pilihan dari `data[]` pada daftar metode dan simpan `id` yang dipilih di payment attempt; jangan hardcode `qris` atau menebak metode lain. Daftar dapat berubah dan `min_price`/`max_price` tiap metode perlu diperhatikan. Daftar mencerminkan ketersediaan upstream, bukan jaminan sesi checkout siap. CGS dapat menampilkan QR inline atau tombol handoff yang diklik pelanggan untuk URL HTTPS pada host exact `checkout.xendit.co`/`app.midtrans.com`; host lain, Trakteer status page, dan short link ditolak (`trakteer_checkout_unavailable`). Jangan melewati checkout CGS dengan mengirim pengguna ke URL provider dari backend QuranKu.

Callback adalah notifikasi utama. Redirect kembali ke QuranKu, parameter browser, atau tertutupnya halaman checkout **bukan** bukti pembayaran. Checkout CGS berada di origin lain dan dilindungi kebijakan anti-iframe; arahkan pengguna ke halaman checkout CGS, jangan mencoba menanamkannya dalam `iframe`.

Tombol **Tes webhook** di admin CGS Pay mengirim event bertanda tangan `webhook.test`—bukan `payment.paid` palsu—ke URL yang tersimpan pada aplikasi CGS. Handler di repo QuranKu harus memverifikasi signature/timestamp, lalu membalas HTTP 2xx dengan JSON yang menggemakan `event` dan `challenge`. Hanya challenge round-trip yang berhasil membuat status endpoint `VERIFIED`; validasi format URL atau response 2xx tanpa echo tidak cukup. Tes ini tidak membuat attempt, payment, event settlement, atau donasi, dan tidak membuktikan bahwa alur pembayaran sudah lulus end-to-end. Jika CGS Pay menampilkan `HTTP 400 unsupported_event`, deploy dukungan challenge pada Worker QuranKu lalu jalankan tes lagi.

CGS Pay adalah lapisan orkestrasi pembayaran, bukan provider settlement yang independen. Pada metode CGS saat ini, `provider: "trakteer"` mengidentifikasi adapter/orchestrator; field `gateway` pada daftar metode mengidentifikasi Xendit atau Midtrans yang menangani metode terpilih. URL checkout upstream dapat berasal dari host partner. Jangan menebak host checkout dari field `provider`: CGS memvalidasi URL dengan allowlist HTTPS exact, dan hanya checkout partner pada `checkout.xendit.co`/`app.midtrans.com` yang dapat ditawarkan di tombol handoff eksplisit pada checkout CGS. URL halaman status Trakteer dan short link tidak dibuka oleh browser. Verifikasi konfigurasi connector dan daftar metode aktual di lingkungan produksi sebelum cutover. Migrasi QuranKu mengubah jalur integrasi menjadi API dan checkout CGS, tetapi **tidak otomatis mengganti akun kreator, settlement, biaya, atau persyaratan provider**. Minimum nominal, harga unit, metode, dan biaya mengikuti konfigurasi CGS—jangan menganggapnya sama dengan secret atau `INFAQ_UNIT_PRICE` Trakteer di Worker QuranKu. Token `X-Webhook-Token` untuk Trakteer → CGS berbeda dari `CGS_WH_SECRET` untuk CGS → QuranKu.

## 2. Kondisi QuranKu yang perlu dipertahankan

Berdasarkan source yang ditinjau:

- `src/pages/infaq.js` saat ini membuka modal Trakteer (`/v1/lanteraku/tip/embed/modal`) dan memuat Papan Kebaikan dari endpoint donatur. Form aktif menyerahkan input nominal/nama/pesan ke Trakteer; halaman QuranKu belum memiliki form CGS dengan `selectedAmount`/`optionalMessage` atau pemilih metode dinamis seperti contoh di bawah. Saat membuat UI CGS, muat daftar terbaru dari route metode QuranKu; jangan menetapkan `qris` sebagai pilihan tunggal. Daftar live boleh menampilkan metode non-QRIS yang dilaporkan tersedia, tetapi tangani create yang ditolak bila sesi tidak menghasilkan QR atau URL gateway terverifikasi; fixture otomatis bukan bukti transaksi live.
- `src/api/infaq-api.js` dan rute Worker `/api/infaq/*` masih ada, tetapi bukan API yang dipanggil halaman INFAQ aktif tersebut.
- Konfirmasi dan papan donasi saat ini bersumber dari webhook/Public API Trakteer. Skema `donations` sudah dibuat otomatis oleh `ensureSchema()` di `functions/lib/db.js` dan memiliki kolom `source`, `message`, `amount`, dan `created_at`.
- `GET /api/donors` hanya membuka hitungan dan pesan/doa anonim, bukan nama atau nominal donatur.

Karena itu, migrasi harus menambahkan rute baru—misalnya `/api/cgs/infaq/create`, `/api/cgs/infaq/status`, dan `/api/cgs/webhook`—bukan memakai ulang `/api/trakteer-webhook` atau menganggap endpoint `/api/infaq/create` lama sebagai flow aktif. **Penting untuk cutover:** `worker/index.js` QuranKu masih menjalankan cron `syncSupports` (bila `TRAKTEER_API_KEY` tersedia), dan `/api/trakteer-webhook` juga menulis ke `donations`. Karena provider di belakang CGS saat ini tetap Trakteer, dukungan yang sama bisa masuk lagi lewat salah satu jalur itu setelah callback CGS mencatatnya—baris CGS memakai ID berbeda sehingga deduplikasi ID biasa tidak cukup. Contoh callback di bawah menganggap callback CGS adalah satu-satunya penulis `donations` untuk pembayaran baru. Setelah transaksi langsung lama selesai, gate/nonaktifkan sinkronisasi `syncSupports` dan ingest Trakteer langsung untuk pembayaran mode CGS; jangan sekadar menghapus secret tanpa memeriksa pemakaian legacy. Alternatifnya, pertahankan jalur Trakteer sebagai satu-satunya penulis papan dan hapus INSERT `donations` dari callback CGS. Jika kedua jalur harus tetap aktif, bangun deduplikasi memakai ID transaksi provider yang stabil dan unique constraint—jangan mengandalkan kemiripan nama/nominal/waktu.

## 3. Siapkan aplikasi QuranKu di CGS Pay

Aplikasi QuranKu sudah terdaftar di CGS Pay; **jangan membuat aplikasi kedua**. Pengaturan aplikasi dan pengaturan Worker berada di sistem yang berbeda:

1. Di admin **CGS Pay**, buka aplikasi QuranKu yang sudah ada. Pastikan identitas app benar, status lifecycle sesuai kebutuhan (`ACTIVE`/`SUSPENDED`), dan cek apakah webhook URL yang sekarang dipakai consumer lain.
2. Ambil atau gunakan API key aplikasi (`cgs_live_…`) dan `whSecret` yang bersesuaian. Simpan keduanya sebagai secrets di **Worker QuranKu**. API key dan `whSecret` berbeda fungsinya; jangan gunakan admin key CGS.
3. Di repo **QuranKu**, implementasikan dan deploy route `POST /api/cgs/webhook` lebih dulu. Handler harus menerima `payment.paid` serta challenge `webhook.test` seperti bagian 9. Deployment ini dilakukan lewat proses repo QuranKu; merge/deploy repo CGS tidak mengubah Worker QuranKu.
4. Setelah route callback QuranKu tersedia, di admin **CGS Pay** ubah webhook URL aplikasi yang sudah ada menjadi:

   ```text
   https://quran.cgs.my.id/api/cgs/webhook
   ```

   Gunakan hostname kanonis QuranKu yang tercantum di source (`https://quran.cgs.my.id`); `quranku.cgs.my.id` tidak ada di allowlist CORS saat ini dan belum diverifikasi sebagai alias. Perubahan URL membatalkan hasil tes endpoint sebelumnya dan berlaku untuk semua callback aplikasi tersebut. Setelah menyimpan URL, tekan **Tes webhook** di workspace aplikasi CGS. Bila gagal, perbaiki receiver di repo QuranKu dan deploy ulang sebelum mengetes kembali; jangan menganggap sekadar menyimpan URL sebagai verifikasi. Callback payment yang mendapat non-2xx akan masuk antrean retry CGS.
5. Catat prefix 2–5 karakter yang sudah ada dan jangan ganti jika tidak perlu. QuranKu dapat memakai base URL `https://pay.cgs.my.id` atau alias transaksi `https://pay.zevo.biz.id`; keduanya menuju layanan dan D1 yang sama. Tetapkan satu host secara eksplisit di `CGS_BASE`; `app_id` tidak perlu dikirim karena API key menentukan aplikasi.

Jika API key atau `whSecret` lama hilang, jangan membuat app duplikat atau mengirim secret lewat chat. Source CGS saat ini tidak menyediakan aksi admin self-service untuk melihat ulang atau merotasi `whSecret`; koordinasikan penggantian dengan operator melalui kanal operasional yang disetujui. Rotasi harus memperbarui secret di kedua sisi (CGS dan QuranKu), lalu Tes webhook dijalankan ulang. URL webhook disimpan di konfigurasi aplikasi **CGS Pay**, bukan sebagai secret QuranKu; jika domain QuranKu berubah, perbarui URL webhook di admin CGS serta `return_url`/origin yang relevan di konfigurasi QuranKu.

## 4. Simpan secret di Cloudflare Worker QuranKu

Langkah ini mengubah **Worker QuranKu**, bukan Worker CGS. Di clone repo `wnr-code/quran-cgs` atau Cloudflare Dashboard → Workers & Pages → Worker `quran-cgs` → **Settings → Variables and Secrets**, buat variable bertipe **Secret**:

```text
CGS_APP_API_KEY
CGS_WH_SECRET
CGS_REQUEST_HASH_SECRET  # diperlukan hanya jika menerima phone/cashtag; secret acak khusus, minimal 32 karakter
```

Atau gunakan Wrangler dari clone repo QuranKu (perintah akan meminta nilainya secara interaktif):

```sh
npx wrangler secret put CGS_APP_API_KEY
npx wrangler secret put CGS_WH_SECRET
npx wrangler secret put CGS_REQUEST_HASH_SECRET  # hanya bila memakai phone/cashtag
```

`CGS_APP_API_KEY` dan `CGS_WH_SECRET` wajib. `CGS_REQUEST_HASH_SECRET` hanya diperlukan bila Worker memproses `phone`/`cashtag`; secret khusus ini dipakai untuk HMAC fingerprint data kontak yang disimpan pada `request_hash`. Jangan gunakan ulang API key atau `whSecret` sebagai `CGS_REQUEST_HASH_SECRET`—ini berbeda dari fingerprint verifikasi `whSecret` di `/api/cgs/diag`. Untuk local development, simpan nilai uji hanya di `.dev.vars` yang diabaikan Git. Jangan menaruh secret di `[vars]` pada `wrangler.toml`. URL CGS dapat ditetapkan sebagai konstanta `https://pay.cgs.my.id` atau `https://pay.zevo.biz.id`; jangan menerima base URL dari request browser.

D1 QuranKu sudah diikat sebagai `DB` (`database_name = "quran"`). Contoh berikut memakai `env.DB`, sesuai `worker/index.js` QuranKu.

## 5. Tambahkan tabel attempt dan event ke D1

SQL di bawah hanya untuk D1 **QuranKu** (`database_name = "quran"`), bukan D1 CGS Pay (`paycgs-hub`). Di repo `wnr-code/quran-cgs`, tambahkan `CREATE TABLE` ke daftar `STATEMENTS` dalam `functions/lib/db.js`, agar dibuat idempoten lewat `ensureSchema(env.DB)` seperti skema QuranKu yang sekarang. Jangan mengubah tabel atau data Trakteer yang sudah ada. Jangan salin SQL ini ke folder `migrations/` CGS Payment Hub atau jalankan migrasi CGS untuk menerapkannya ke database QuranKu.

```sql
CREATE TABLE IF NOT EXISTS cgs_payment_attempts (
  attempt_id TEXT PRIMARY KEY,
  request_key TEXT NOT NULL UNIQUE,
  request_hash TEXT NOT NULL,
  external_reference TEXT NOT NULL UNIQUE,
  cgs_payment_id TEXT UNIQUE,
  cgs_order_id TEXT UNIQUE,
  payment_method TEXT NOT NULL,
  requested_amount INTEGER NOT NULL CHECK (requested_amount > 0),
  amount INTEGER CHECK (amount IS NULL OR amount > 0),
  currency TEXT NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  status TEXT NOT NULL DEFAULT 'CREATING'
    CHECK (status IN ('CREATING', 'PENDING', 'PAID', 'EXPIRED', 'FAILED')),
  provider_checkout_ready INTEGER NOT NULL DEFAULT 0
    CHECK (provider_checkout_ready IN (0, 1)),
  checkout_url TEXT,
  message TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at TEXT,
  paid_at INTEGER,
  paid_event_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_cgs_attempts_status_created
  ON cgs_payment_attempts(status, created_at);

CREATE TABLE IF NOT EXISTS cgs_webhook_events (
  event_id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL DEFAULT '',
  payment_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  body_hash TEXT NOT NULL,
  received_at INTEGER NOT NULL
);
```

`request_key` adalah idempotency key lokal dari browser untuk satu upaya klik; `attempt_id`, `Idempotency-Key` CGS, dan `external_reference` dibuat stabil oleh Worker. `message` dibersihkan lalu disimpan lokal agar dapat ditampilkan di papan hanya setelah pembayaran terverifikasi. Jangan menyimpan nama jika tidak diperlukan. Karena pesan tersimpan sebelum pembayaran, tetapkan retensi dan hapus pesan dari attempt `EXPIRED`/gagal setelah jangka waktu yang disepakati; sesuaikan juga kebijakan privasi QuranKu. Untuk rollout pertama, fitur pesan/doa CGS boleh dinonaktifkan agar data hanya dicatat setelah `PAID`.

Jika proyek memilih migrasi SQL bernomor alih-alih `ensureSchema()`, buat migrasi baru dengan SQL yang sama dan terapkan melalui prosedur QuranKu. Jangan menjalankan migrasi D1 produksi hanya untuk mencoba contoh ini.

## 6. Tambahkan rute Worker yang terpisah

Di `worker/index.js` **repo QuranKu**, import handler baru dan petakan di dalam blok `/api/*` sebelum fallback `not_found`:

```js
import { onRequestGet as cgsMethods } from '../functions/api/cgs-payment-methods.js'
import { onRequestPost as cgsCreate } from '../functions/api/cgs-infaq-create.js'
import { onRequestGet as cgsStatus } from '../functions/api/cgs-infaq-status.js'
import { onRequestPost as cgsWebhook } from '../functions/api/cgs-webhook.js'
```

Buat handler `functions/api/cgs-payment-methods.js` sebagai proxy server-side. Kirim hanya field publik yang diperlukan UI; jangan meneruskan body/error upstream mentah. Contoh berikut menolak respons salah format dan tidak menyimpan metode sebagai daftar permanen:

```js
import { json } from '../lib/db.js'

export async function onRequestGet() {
  try {
    const upstream = await fetch('https://pay.cgs.my.id/api/v1/payment-methods', {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(10_000)
    })
    const payload = await upstream.json()
    if (!upstream.ok || !Array.isArray(payload?.data)) throw new Error('bad_upstream')

    const data = payload.data
      .filter((item) => item && typeof item.id === 'string' &&
        /^[a-z0-9_-]{1,32}$/i.test(item.id) && typeof item.label === 'string')
      .map((item) => ({
        id: item.id,
        label: item.label,
        description: typeof item.description === 'string' ? item.description : '',
        group_label: typeof item.group_label === 'string' ? item.group_label : '',
        gateway: typeof item.gateway === 'string' ? item.gateway : null,
        min_price: Number.isSafeInteger(item.min_price) ? item.min_price : null,
        max_price: Number.isSafeInteger(item.max_price) ? item.max_price : null,
        fee: Number.isFinite(item.fee) ? item.fee : null,
        fee_percent: Number.isFinite(item.fee_percent) ? item.fee_percent : null
      }))
    return json({ ok: true, data }, 200) // Tambahkan Cache-Control: no-store.
  } catch {
    return json({ ok: false, error: 'cgs_payment_methods_unavailable' }, 502)
  }
}
```

Di dalam `if (p.startsWith('/api/')) { ... }` yang sudah ada, tambahkan mapping ini sebelum fallback `not_found`:

```js
const cgs = {
  'GET /api/cgs/payment-methods': cgsMethods,
  'POST /api/cgs/infaq/create': cgsCreate,
  'GET /api/cgs/infaq/status': cgsStatus,
  'POST /api/cgs/webhook': cgsWebhook
}[`${m} ${p}`]
if (cgs) return await cgs({ ...base, params: {} })
```

Website QuranKu dapat memakai URL relatif `/api/cgs/payment-methods` dan `/api/cgs/infaq/*`. **Di Android Capacitor jangan memakai URL relatif:** WebView berasal dari `https://localhost`, sehingga relative fetch akan menuju localhost, bukan Worker QuranKu. Untuk native, kirim request ke `APP.origin` (`https://quran.cgs.my.id`) dengan CORS; source `worker/index.js` saat ini mengizinkan origin `https://localhost` dan header `Content-Type`. Karena itu, kirim **kunci idempotensi lokal di body JSON** (`client_request_key`), bukan custom header dari browser. Header `Idempotency-Key` tetap dipakai oleh Worker saat memanggil CGS server-to-server. Terapkan URL absolut yang sama untuk endpoint metode/status. Jika origin native/web berubah, perbarui allowlist CORS sebelum rilis. Callback CGS adalah server-to-server, bukan request browser. Pastikan route metode memiliki `Cache-Control: no-store` (atau cache sangat singkat di server) agar pilihan tidak basi.

Terapkan validasi input, batas ukuran request, dan rate limit yang sama ketatnya dengan endpoint pembuatan infaq yang sudah ada. Jangan membuka endpoint create sebagai proxy URL bebas.

## 7. Buat payment dari Worker—bukan dari browser

Contoh berikut adalah pola Worker di **repo QuranKu** untuk endpoint `functions/api/cgs-infaq-create.js`. Ia mengasumsikan `json`, `cleanText`, dan `ensureSchema` yang sudah ada di `functions/lib/db.js`. Sesuaikan error mapping dan rate-limit helper dengan source QuranKu terbaru sebelum dipakai.

```js
import { cleanText, ensureSchema, json } from '../lib/db.js'

const CGS_BASE = 'https://pay.cgs.my.id'
const RETURN_URL = 'https://quran.cgs.my.id/infaq'
const MAX_IDR = 10_000_000 // batas API CGS saat panduan ini ditulis
const encoder = new TextEncoder()

async function sha256Hex(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function hmacHex(secret, value) {
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  )
  const signed = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value)))
  return Array.from(signed, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function findAttempt(db, requestKey) {
  return db.prepare('SELECT * FROM cgs_payment_attempts WHERE request_key = ? LIMIT 1')
    .bind(requestKey).first()
}

async function readJsonBody(request, maxBytes = 8192) {
  const declaredLength = Number(request.headers.get('content-length') || 0)
  if (declaredLength > maxBytes) throw new Error('too_large')
  if (!request.body) throw new Error('bad_json')

  const reader = request.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        try { await reader.cancel() } catch {}
        throw new Error('too_large')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  let raw
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return JSON.parse(raw)
  } catch {
    throw new Error('bad_json')
  }
}

export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.CGS_APP_API_KEY) {
    return json({ ok: false, error: 'not_configured' }, 503)
  }

  let body
  try {
    body = await readJsonBody(request)
  } catch (error) {
    return json({ ok: false, error: error?.message === 'too_large' ? 'too_large' : 'bad_json' },
      error?.message === 'too_large' ? 413 : 400)
  }

  const requestKey = typeof body?.client_request_key === 'string' ? body.client_request_key : ''
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(requestKey)) {
    return json({ ok: false, error: 'idempotency_key_required' }, 400)
  }

  // QuranKu adalah infaq sukarela: nominal berasal dari pilihan pengguna,
  // lalu divalidasi oleh Worker. Jangan menerima order_id/amount dari klien
  // sebagai bukti lunas atau sebagai produk/harga dari toko.
  const requestedAmount = body?.amount
  if (typeof requestedAmount !== 'number' || !Number.isSafeInteger(requestedAmount) ||
      requestedAmount <= 0 || requestedAmount > MAX_IDR) {
    return json({ ok: false, error: 'invalid_amount' }, 400)
  }

  // Ambil id dari pemilih yang diisi menggunakan GET /api/cgs/payment-methods.
  // Nilai browser tetap tidak dipercaya; endpoint create CGS memvalidasi lagi
  // apakah metode masih tersedia saat request ini diproses.
  const paymentMethod = typeof body?.payment_method === 'string'
    ? body.payment_method.trim().toLowerCase()
    : ''
  if (!/^[a-z0-9_-]{1,32}$/.test(paymentMethod)) {
    return json({ ok: false, error: 'invalid_payment_method' }, 400)
  }
  if (body?.phone !== undefined && body.phone !== null && typeof body.phone !== 'string') {
    return json({ ok: false, error: 'invalid_phone' }, 400)
  }
  if (body?.cashtag !== undefined && body.cashtag !== null && typeof body.cashtag !== 'string') {
    return json({ ok: false, error: 'invalid_cashtag' }, 400)
  }
  const phone = typeof body?.phone === 'string' ? body.phone.trim() : ''
  const cashtag = typeof body?.cashtag === 'string' ? body.cashtag.trim() : ''
  if (phone.length > 20 || cashtag.length > 64) {
    return json({ ok: false, error: 'invalid_payment_method_details' }, 400)
  }
  if ((paymentMethod === 'ovo' || paymentMethod === 'linkaja') && !/^08\d{6,13}$/.test(phone)) {
    return json({ ok: false, error: 'payment_phone_required' }, 400)
  }
  if (paymentMethod === 'jenius' && !cashtag) {
    return json({ ok: false, error: 'payment_cashtag_required' }, 400)
  }
  if ((phone || cashtag) && (!env.CGS_REQUEST_HASH_SECRET || env.CGS_REQUEST_HASH_SECRET.length < 32)) {
    return json({ ok: false, error: 'request_hash_secret_not_configured' }, 503)
  }

  const rounding = body?.rounding === 'up' ? 'up' : null
  if (body?.rounding !== undefined && body.rounding !== null && body.rounding !== 'up') {
    return json({ ok: false, error: 'invalid_rounding' }, 400)
  }
  if (rounding && body?.rounding_consent !== true) {
    return json({ ok: false, error: 'rounding_consent_required' }, 400)
  }
  const message = cleanText(String(body?.message || '').replace(/\s+/g, ' '), 280)
  const methodInputFingerprint = phone || cashtag
    ? await hmacHex(env.CGS_REQUEST_HASH_SECRET, JSON.stringify({ phone, cashtag }))
    : null
  const requestHash = await sha256Hex(JSON.stringify({
    requestedAmount, paymentMethod, rounding, message, methodInputFingerprint
  }))

  await ensureSchema(env.DB)
  let attempt = await findAttempt(env.DB, requestKey)
  if (attempt && attempt.request_hash !== requestHash) {
    return json({ ok: false, error: 'idempotency_conflict' }, 409)
  }
  if (attempt && (attempt.status === 'FAILED' || attempt.status === 'EXPIRED')) {
    return json({ ok: false, error: 'attempt_terminal', attempt_id: attempt.attempt_id }, 409)
  }

  if (!attempt) {
    // ID attempt dibuat server-side dan dipakai ulang saat retry. Jangan buat
    // ID baru untuk retry request_key yang sama.
    const attemptId = crypto.randomUUID().replace(/-/g, '')
    const externalReference = `QK-${attemptId.toUpperCase()}`
    const now = Date.now()
    await env.DB.prepare(`
      INSERT OR IGNORE INTO cgs_payment_attempts
        (attempt_id, request_key, request_hash, external_reference, payment_method,
         requested_amount, currency, status, message, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'IDR', 'CREATING', ?, ?, ?)
    `).bind(attemptId, requestKey, requestHash, externalReference, paymentMethod,
      requestedAmount, message, now, now).run()
    attempt = await findAttempt(env.DB, requestKey)
    if (!attempt || attempt.request_hash !== requestHash) {
      return json({ ok: false, error: 'idempotency_conflict' }, 409)
    }
  }

  // Pembayaran yang sudah terkonfirmasi tidak perlu membuat checkout lagi.
  if (attempt.status === 'PAID') {
    return json({
      ok: true,
      attempt_id: attempt.attempt_id,
      payment_id: attempt.cgs_payment_id,
      order_id: attempt.cgs_order_id,
      status: 'PAID',
      requested_amount: attempt.requested_amount,
      amount: attempt.amount
    })
  }

  // Setelah dibuat, retry mengembalikan URL yang tersimpan. Jangan membuat
  // attempt/Idempotency-Key CGS baru untuk request_key yang sama.
  if (attempt.checkout_url && attempt.provider_checkout_ready) {
    return json({
      ok: true,
      attempt_id: attempt.attempt_id,
      payment_id: attempt.cgs_payment_id,
      order_id: attempt.cgs_order_id,
      status: attempt.status,
      requested_amount: attempt.requested_amount,
      amount: attempt.amount,
      checkout_url: attempt.checkout_url,
      expires_at: attempt.expires_at
    })
  }

  const attemptId = attempt.attempt_id
  const payload = {
    amount: requestedAmount,
    currency: 'IDR',
    payment_method: paymentMethod,
    ...(phone ? { phone } : {}),
    ...(cashtag ? { cashtag } : {}),
    external_reference: attempt.external_reference,
    description: 'Infaq sukarela QuranKu',
    return_url: `${RETURN_URL}?cgs_attempt=${encodeURIComponent(attemptId)}`,
    ...(rounding ? { rounding } : {})
  }

  let upstream
  let data
  try {
    upstream = await fetch(`${CGS_BASE}/api/v1/payments/create`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.CGS_APP_API_KEY}`,
        'idempotency-key': `quranku-${attemptId}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000)
    })
    data = await upstream.json()
  } catch {
    // Request mungkin sudah diterima CGS. Frontend boleh retry dengan
    // request_key dan payload yang sama; upstream key tetap sama.
    return json({ ok: false, error: 'cgs_unavailable', attempt_id: attemptId }, 502)
  }

  if (!upstream.ok) {
    const code = data?.error?.code || 'cgs_api_error'
    // Error 4xx selain timeout/rate limit bersifat terminal untuk payload ini.
    // Untuk nominal baru/pembulatan yang disetujui pengguna, buat attempt/key baru.
    if (upstream.status >= 400 && upstream.status < 500 &&
        upstream.status !== 408 && upstream.status !== 429) {
      await env.DB.prepare(`
        UPDATE cgs_payment_attempts SET status = 'FAILED', updated_at = ?
         WHERE attempt_id = ? AND status = 'CREATING'
      `).bind(Date.now(), attemptId).run()
    }
    return json({ ok: false, error: code, attempt_id: attemptId }, upstream.status)
  }

  if (typeof data.payment_id !== 'string' || typeof data.order_id !== 'string' ||
      !['PENDING', 'PAID', 'FAILED', 'EXPIRED', 'CANCELLED'].includes(data.status) ||
      data.currency !== 'IDR' || typeof data.amount !== 'number' ||
      !Number.isSafeInteger(data.amount) || data.amount <= 0) {
    return json({ ok: false, error: 'invalid_cgs_response' }, 502)
  }

  if (['FAILED', 'EXPIRED', 'CANCELLED'].includes(data.status)) {
    const localStatus = data.status === 'EXPIRED' ? 'EXPIRED' : 'FAILED'
    const now = Date.now()
    await env.DB.prepare(`
      UPDATE cgs_payment_attempts
         SET cgs_payment_id = ?, cgs_order_id = ?, amount = ?, status = ?,
             provider_checkout_ready = 0, checkout_url = NULL,
             expires_at = ?, updated_at = ?
       WHERE attempt_id = ? AND request_hash = ? AND status <> 'PAID'
    `).bind(data.payment_id, data.order_id, Number(data.amount), localStatus,
      typeof data.expires_at === 'string' ? data.expires_at : null,
      now, attemptId, requestHash).run()
    return json({ ok: false, error: 'payment_terminal', attempt_id: attemptId, status: localStatus }, 409)
  }

  let checkout
  try {
    checkout = new URL(data?.checkout_url)
  } catch {
    return json({ ok: false, error: 'invalid_cgs_checkout_url' }, 502)
  }
  if (checkout.origin !== CGS_BASE || !checkout.pathname.startsWith('/checkout/')) {
    return json({ ok: false, error: 'invalid_cgs_checkout_url' }, 502)
  }

  const ready = data.provider_checkout_ready === true
  const now = Date.now()
  await env.DB.prepare(`
    UPDATE cgs_payment_attempts
       SET cgs_payment_id = ?, cgs_order_id = ?, amount = ?,
           status = CASE WHEN status IN ('PAID', 'EXPIRED', 'FAILED') THEN status ELSE 'PENDING' END,
           checkout_url = ?, provider_checkout_ready = ?, expires_at = ?, updated_at = ?
     WHERE attempt_id = ? AND request_hash = ?
  `).bind(data.payment_id, data.order_id, Number(data.amount), checkout.href,
    ready ? 1 : 0, typeof data.expires_at === 'string' ? data.expires_at : null,
    now, attemptId, requestHash).run()

  const saved = await findAttempt(env.DB, requestKey)
  if (!saved) return json({ ok: false, error: 'attempt_not_saved' }, 500)
  const status = saved.status
  if (status === 'FAILED' || status === 'EXPIRED') {
    return json({ ok: false, error: 'attempt_terminal', attempt_id: attemptId, status }, 409)
  }
  const checkoutReady = Boolean(saved.provider_checkout_ready)
  return json({
    ok: true,
    attempt_id: attemptId,
    payment_id: data.payment_id,
    order_id: data.order_id,
    status,
    requested_amount: Number(data.requested_amount ?? requestedAmount),
    amount: Number(data.amount),
    provider_checkout_ready: checkoutReady,
    checkout_url: checkoutReady && status !== 'PAID' ? checkout.href : null,
    expires_at: data.expires_at || null
  }, status === 'PAID' ? 200 : checkoutReady ? 201 : 202)
}
```

Catatan untuk contoh create:

- Kunci idempotensi lokal dibuat frontend sekali per **logical payment attempt** (misalnya `crypto.randomUUID()`) dan dikirim sebagai `client_request_key` di body JSON, bukan header. Worker meneruskan idempotensi ke CGS lewat header `Idempotency-Key` server-to-server. Retry jaringan atau submit ulang saat request yang sama belum selesai harus memakai **key dan body yang sama dalam jendela retensi Idempotency-Key CGS 48 jam**; setelah jendela lewat, rekonsiliasi status dahulu dan jangan retry create secara buta karena `external_reference` tetap unik. Disable tombol selama proses agar tap ganda tidak membuat dua pembayaran. Key baru berarti attempt infaq baru. Simpan key dalam state untuk seluruh retry; jika perlu memulihkan request setelah reload, simpan sementara di `sessionStorage` (key ini bukan secret) dan hapus setelah checkout berhasil dibuat atau attempt dibatalkan.
- Worker membuat ID attempt dan `external_reference` stabil sebelum memanggil CGS. `external_reference` harus unik untuk setiap attempt.
- Jumlah final CGS dapat berbeda bila `rounding: "up"` disetujui. Tampilkan `requested_amount` dan `amount` dari respons lalu minta persetujuan atas nominal final **sebelum membuka checkout**. Jika pengguna menolak, jangan navigasikan ke checkout; biarkan attempt tidak terbayar/kedaluwarsa dan gunakan key baru bila ia mengajukan nominal lain.
- Jika respons `202` atau `provider_checkout_ready: false`, tampilkan status “menyiapkan pembayaran” dan polling endpoint QuranKu `/api/cgs/infaq/status?attempt_id=...`; Worker status memeriksa kesiapan lewat `GET /api/v1/payments/{payment_id}` server-to-server. Jika request create timeout sebelum ID CGS tersimpan, retry create dengan key dan body lokal yang sama dalam jendela retensi CGS 48 jam untuk memulihkan attempt—jangan buat attempt baru. Setelah window lewat, rekonsiliasi dulu dan jangan retry create secara buta. Jangan arahkan browser ke URL Trakteer; gunakan checkout CGS hanya setelah siap.
- Muat `GET /api/cgs/payment-methods` saat menampilkan form, lalu kirim `payment_method` dengan ID pilihan pengguna. Worker menyimpan ID itu pada attempt dan meneruskannya ke CGS; CGS memvalidasi ulang ketersediaannya. Jangan hardcode QRIS. Bila metode memerlukan `phone`/`cashtag`, validasi di Worker dan kirim hanya field terkait. Simpan hanya HMAC fingerprint field kontak ke `request_hash`, bukan nilai mentah.
- Jangan mengasumsikan semua metode upstream dapat dirender: checkout Support saat ini hanya menerima QRIS Trakteer dengan QR inline yang tervalidasi; semua metode bank/VA/e-wallet disembunyikan sampai tersedia instruksi native resmi. Untuk integrasi aplikasi terautentikasi lain, CGS checkout dapat memakai QR inline atau handoff gateway exact yang di-allowlist. Jangan membuat redirect dari Worker QuranKu ke URL provider. Jika instruksi aman tidak tersedia, tangani `trakteer_checkout_unavailable` atau `support_checkout_unavailable` sesuai endpoint dan pertahankan status attempt secara aman.
- Batas maksimum API create adalah Rp10.000.000. Minimum dan langkah unit Trakteer mengikuti konfigurasi kreator CGS dan dapat menimbulkan `amount_requires_rounding`. Jangan menebak harga unit atau membulatkan diam-diam.

## 8. Poll status lokal dan tampilkan halaman checkout

Buat `functions/api/cgs-infaq-status.js` sebagai endpoint QuranKu yang mencari `attempt_id` acak dari D1 dan hanya mengembalikan field publik. Pada Android, panggil melalui `quranApiUrl()` di atas. Jika attempt masih `PENDING`, sudah memiliki `cgs_payment_id`, tetapi instruksi provider belum siap, Worker boleh polling `GET /api/v1/payments/{payment_id}` memakai `CGS_APP_API_KEY`; sebelum menyimpan hasil, cocokkan `payment_id`, `order_id`, `amount`, dan `currency` dengan baris D1. Perbarui readiness/expiry dan status terminal `FAILED`/`EXPIRED` dari respons itu—status lokal `PAID` tetap berasal dari webhook terverifikasi. Kembalikan `checkout_url` hanya setelah provider siap. Contoh respons publik:

```json
{
  "ok": true,
  "attempt_id": "<id-acak>",
  "status": "PENDING",
  "requested_amount": 15000,
  "amount": 15000,
  "provider_checkout_ready": false,
  "checkout_url": null,
  "expires_at": "<ISO-8601>"
}
```

Jangan mengembalikan API key, `whSecret`, raw webhook, nama, atau pesan donatur. Frontend dapat polling endpoint lokal ini setelah kembali dari checkout. Status berubah menjadi `PAID` hanya setelah handler webhook yang terverifikasi memperbarui D1. Setelah status paid, muat ulang `/api/donors` untuk memperbarui Papan Kebaikan.

Link tombol “Bayar dengan CGS Pay” harus membuka `checkout_url` sebagai navigasi halaman penuh atau tab baru yang dibuka langsung dari aksi pengguna. Jangan gunakan `iframe` untuk checkout CGS. Checkout CGS saat ini menampilkan link `return_url` setelah statusnya `PAID`, jadi jangan mengandalkan tombol kembali untuk kasus batal/kedaluwarsa. Pada Android Capacitor, `location.assign()` dan URL HTTPS return tidak otomatis menjamin pengguna kembali ke aplikasi native; uji alurnya, dan jika harus membuka ulang app, siapkan Android App Links/deep-link yang sesuai. Simpan `attempt_id` untuk pengecekan setelah kembali; parameter `cgs_attempt` di `return_url` contoh di atas bersifat acak dan bukan credential.

Contoh klien berikut dapat dipakai dari halaman INFAQ dengan penyesuaian UI. `Capacitor` dan `APP` sudah tersedia di `src/pages/infaq.js`; jika kodenya dipindah, impor dari `@capacitor/core` dan `../config.js`. Pada web, request memakai origin halaman; pada Android, ia memakai host Worker publik. Jangan menambahkan CGS API key ke JavaScript browser:

```js
function quranApiUrl(path) {
  const origin = Capacitor.isNativePlatform() ? APP.origin : location.origin
  return new URL(path, origin).href
}

async function getCgsPaymentMethods() {
  const response = await fetch(quranApiUrl('/api/cgs/payment-methods'), { cache: 'no-store' })
  const result = await response.json()
  if (!response.ok || !Array.isArray(result.data)) {
    throw new Error(result.error || 'Metode pembayaran CGS belum dapat dimuat')
  }
  return result.data // Render label/description; submit id, jangan hardcode qris.
}

async function getCgsAttemptStatus(attemptId) {
  const path = `/api/cgs/infaq/status?attempt_id=${encodeURIComponent(attemptId)}`
  const response = await fetch(quranApiUrl(path))
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Status pembayaran belum dapat dibaca')
  return result
}

async function confirmFinalAmountIfNeeded(state, confirmFinalAmount) {
  const requestedAmount = Number(state.requested_amount)
  const amount = Number(state.amount)
  if (requestedAmount !== amount) {
    const approved = typeof confirmFinalAmount === 'function' &&
      await confirmFinalAmount({ requestedAmount, amount })
    if (!approved) throw new Error('Nominal akhir belum disetujui; checkout tidak dibuka.')
  }
}

async function beginCgsInfaq({
  selectedAmount, paymentMethod, phone, cashtag, optionalMessage, requestKey,
  rounding = null, roundingConsent = false, confirmFinalAmount
}) {
  // paymentMethod.id harus berasal dari getCgsPaymentMethods().
  // requestKey dibuat satu kali per logical attempt; jika create timeout,
  // ulangi dengan key dan payload yang sama, termasuk metode/field wajib.
  if (typeof paymentMethod !== 'string' || !/^[a-z0-9_-]{1,32}$/i.test(paymentMethod)) {
    throw new Error('Pilih metode pembayaran yang tersedia dari CGS')
  }
  const payload = {
    amount: selectedAmount,
    payment_method: paymentMethod,
    ...(phone ? { phone } : {}), // hanya jika metode terpilih memerlukannya
    ...(cashtag ? { cashtag } : {}), // hanya jika metode terpilih memerlukannya
    message: optionalMessage,
    client_request_key: requestKey,
    ...(rounding ? { rounding, rounding_consent: roundingConsent } : {})
  }
  const response = await fetch(quranApiUrl('/api/cgs/infaq/create'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload)
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Pembayaran belum dapat dibuat')
  if (typeof result.attempt_id !== 'string') throw new Error('ID pembayaran tidak valid')

  if (result.status === 'PAID') return result.attempt_id
  if (result.provider_checkout_ready && result.checkout_url) {
    await confirmFinalAmountIfNeeded(result, confirmFinalAmount)
    // Navigasi satu halaman; checkout CGS tidak di-embed dalam iframe.
    location.assign(result.checkout_url)
    return result.attempt_id
  }

  // HTTP 202: poll status provider melalui endpoint QuranKu, bukan POST create
  // berulang. Buat POST ulang hanya bila request create sebelumnya timeout.
  for (let retry = 0; retry < 6; retry++) {
    await new Promise((resolve) => setTimeout(resolve, 1000 * (retry + 1)))
    const status = await getCgsAttemptStatus(result.attempt_id)
    if (status.status === 'PAID') return result.attempt_id
    if (status.status === 'FAILED' || status.status === 'EXPIRED') {
      throw new Error('Attempt pembayaran berakhir. Mulai attempt baru jika ingin mencoba lagi.')
    }
    if (status.provider_checkout_ready && status.checkout_url) {
      await confirmFinalAmountIfNeeded(status, confirmFinalAmount)
      location.assign(status.checkout_url)
      return result.attempt_id
    }
  }
  throw new Error('Checkout masih disiapkan. Coba periksa status lagi tanpa membuat attempt baru.')
}
```

`confirmFinalAmount` harus menampilkan nominal yang diminta dan nominal tagihan final lalu mengembalikan `true` hanya setelah pengguna setuju; jika ditolak, jangan buka checkout dan biarkan attempt kedaluwarsa. `requestKey` dan seluruh `payload`—termasuk metode, phone/cashtag, nominal, dan pesan—harus tetap sama pada retry otomatis. Jika pengguna mengubah metode, field kontak, nominal/persetujuan rounding, atau mencoba lagi setelah attempt terminal, buat key baru dan attempt baru. Jangan log atau simpan nilai phone/cashtag di `localStorage`; bila perlu retry, batasi retensi sesuai kebijakan privasi dan simpan hash-nya dengan HMAC di server. Saat kembali ke `/infaq?cgs_attempt=...`, polling status endpoint lokal; jangan menandai lunas hanya karena `location.assign()` kembali.

Jika callback terlambat/hilang, Worker dapat melakukan rekonsiliasi server-to-server dengan API CGS menggunakan `CGS_APP_API_KEY`:

```text
GET https://pay.cgs.my.id/api/v1/payments/<CGS_PAYMENT_ID>
Authorization: Bearer <CGS_APP_API_KEY>
```

Sebelum memperbarui D1 dari hasil rekonsiliasi, cocokkan `payment_id`, `order_id`, `amount`, `currency`, dan status pada respons dengan record lokal. `external_reference` mungkin tidak dikirim ulang oleh endpoint status CGS; gunakan nilai lokal untuk memastikan kedua ID CGS memang terikat pada attempt/reference tersebut. Jangan melakukan pengecekan ini dari browser.

## 9. Verifikasi callback HMAC di Cloudflare Worker

CGS mengirim `POST application/json` ke URL webhook aplikasi dengan header berikut:

```text
X-CGS-Event-Id: cgs_<event-id>
X-CGS-Delivery-Id: <delivery-id>
X-CGS-Timestamp: <unix-seconds>
X-CGS-Signature: sha256=<64-character-hex>
```

Signature dihitung dari byte body yang persis diterima:

```text
hex(HMAC-SHA256(CGS_WH_SECRET, X-CGS-Timestamp + "." + RAW_HTTP_BODY))
```

Gunakan nilai `whSecret` CGS **persis seperti diterbitkan** (termasuk prefix `cgs_whsec_`) sebagai string UTF-8 untuk kunci HMAC. Bagian acaknya kebetulan dikodekan base64url, tetapi credential lengkap adalah nilai opaque—jangan decode atau ubah ke HEX/Base64. Yang berformat HEX adalah **hasil signature** `sha256=...`, bukan secret. Jika konfigurasi receiver hanya menerima kunci dalam encoding, encode byte UTF-8 dari seluruh nilai secret lalu pastikan receiver decode kembali byte yang sama sebelum menghitung HMAC.

Contoh payload `payment.paid`:

```json
{
  "id": "cgs_pevt_example",
  "event": "payment.paid",
  "data": {
    "payment_id": "pay_example",
    "order_id": "ord_example",
    "reference_code": "QK-ABC123DEFG",
    "external_reference": "QK-00112233445566778899AABBCCDDEEFF",
    "amount": 15000,
    "requested_amount": 15000,
    "currency": "IDR",
    "status": "PAID",
    "provider": "trakteer",
    "payment_method": "<ID_METODE_DARI_DAFTAR>",
    "gateway": "<GATEWAY_DARI_DAFTAR>",
    "provider_reference": "trx_example",
    "paid_at": "2026-12-09T12:00:00.000Z"
  }
}
```

### Challenge endpoint test (tanpa payment)

Sebelum menolak event non-payment, handler harus menerima challenge ini **setelah** memverifikasi signature/timestamp dan kecocokan `event.id` dengan header. Challenge dipantulkan kembali agar CGS memastikan route yang dikonfigurasi benar-benar memahami protokol tes:

```json
{
  "id": "cgs_test_evt_example",
  "event": "webhook.test",
  "data": {
    "challenge": "challenge_example",
    "application_id": "app_example",
    "tested_at": "2026-12-09T12:00:00.000Z"
  }
}
```

Balas `200 application/json` seperti berikut. Jangan membuat/memperbarui attempt, menyimpan payment event, atau menambahkan donasi untuk challenge ini:

```json
{
  "event": "webhook.test",
  "challenge": "challenge_example",
  "message": "Webhook test berhasil. Tidak ada pembayaran yang diproses."
}
```

### Cocokkan `whSecret` tanpa membagikan secret

Pada versi source CGS ini, detail aplikasi menampilkan fingerprint 8 karakter; `/api/cgs/diag` pada source QuranKu yang diperiksa di commit `054c26074c3cf62a60341f5e2ebd25326ba3e051` juga mengembalikan `webhook_secret.fingerprint`. Perubahan dashboard CGS baru tersedia di production setelah deploy. Keduanya memakai HMAC-SHA256 dengan pesan `quranku-cgs-webhook`, mengambil 8 karakter heksadesimal pertama, dan menormalisasi `whSecret` dengan menghapus spasi serta tanda kutip di tepi. Nilai yang sama membantu memastikan kedua sisi memakai secret yang sama setelah normalisasi—fingerprint bukan `whSecret` dan tidak bisa dipakai untuk menandatangani webhook.

Bandingkan hanya kedua nilai fingerprint. Endpoint diag memerlukan token konfigurasi; jangan membagikan token, URL diag ber-token, atau secret mentah. Jika fingerprint berbeda, periksa secret Worker QuranKu dan secret yang tersimpan di CGS melalui kanal operasional aman. Jika sama tetapi webhook tetap mendapat `401`, lanjutkan periksa raw body, timestamp, dan header signature; kecocokan fingerprint saja tidak menguji seluruh proses verifikasi. Pastikan juga deployment production menjalankan versi receiver yang rumus diagnostiknya sama.

Contoh berikut adalah file `functions/api/cgs-webhook.js` yang harus dibuat/diubah dan di-deploy dari **repo QuranKu**. Ia memakai Web Crypto di Cloudflare Workers. Penyimpanan event, perubahan status, dan pencatatan donasi untuk `payment.paid` dilakukan dalam satu `D1.batch()` agar tidak ada status lunas tanpa event yang tersimpan; cabang `webhook.test` harus keluar lebih awal tanpa menyentuh D1.

```js
import { cleanText, ensureSchema, json } from '../lib/db.js'

const encoder = new TextEncoder()
const MAX_BODY_BYTES = 64 * 1024
const MAX_CLOCK_SKEW_SECONDS = 300

async function readRawBody(request) {
  const declared = Number(request.headers.get('content-length') || 0)
  if (declared > MAX_BODY_BYTES || !request.body) throw new Error('too_large')
  const reader = request.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_BODY_BYTES) {
        await reader.cancel()
        throw new Error('too_large')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

async function hmacHex(secret, value) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  )
  const signed = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes))
  return Array.from(signed, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function sha256Hex(value) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
}

function equalHex(a, b) {
  if (!/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false
  let diff = 0
  for (let i = 0; i < 64; i++) diff |= a.toLowerCase().charCodeAt(i) ^ b.toLowerCase().charCodeAt(i)
  return diff === 0
}

const noContent = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })

export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.CGS_WH_SECRET) return json({ ok: false, error: 'not_configured' }, 503)

  let rawBodyBytes
  try {
    rawBodyBytes = await readRawBody(request)
  } catch {
    return json({ ok: false, error: 'invalid_or_large_body' }, 413)
  }

  const timestamp = request.headers.get('X-CGS-Timestamp') || ''
  const signature = request.headers.get('X-CGS-Signature') || ''
  const eventId = request.headers.get('X-CGS-Event-Id') || ''
  const deliveryId = request.headers.get('X-CGS-Delivery-Id') || ''
  if (!/^\d{10}$/.test(timestamp) || !/^cgs_[A-Za-z0-9_-]{1,190}$/.test(eventId) ||
      !deliveryId || deliveryId.length > 200) {
    return json({ ok: false, error: 'invalid_headers' }, 401)
  }
  const seconds = Number(timestamp)
  if (!Number.isSafeInteger(seconds) || Math.abs(Date.now() / 1000 - seconds) > MAX_CLOCK_SKEW_SECONDS) {
    return json({ ok: false, error: 'stale_timestamp' }, 401)
  }
  const match = /^sha256=([a-f0-9]{64})$/i.exec(signature)
  if (!match) return json({ ok: false, error: 'invalid_signature' }, 401)

  // Tanda tangan dihitung atas byte body yang diterima, tanpa parse/re-serialize.
  const prefix = encoder.encode(`${timestamp}.`)
  const signedBody = new Uint8Array(prefix.byteLength + rawBodyBytes.byteLength)
  signedBody.set(prefix)
  signedBody.set(rawBodyBytes, prefix.byteLength)
  const expected = await hmacHex(env.CGS_WH_SECRET, signedBody)
  if (!equalHex(match[1], expected)) return json({ ok: false, error: 'invalid_signature' }, 401)

  let event
  try {
    event = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBodyBytes))
  } catch {
    return json({ ok: false, error: 'bad_json' }, 400)
  }
  if (event?.id !== eventId) return json({ ok: false, error: 'event_id_mismatch' }, 400)

  // Endpoint verification is deliberately non-financial: authenticate the
  // request, echo the random challenge, and never touch D1/payment tables.
  if (event?.event === 'webhook.test') {
    const challenge = typeof event?.data?.challenge === 'string' ? event.data.challenge : ''
    if (!challenge || challenge.length > 200) {
      return json({ ok: false, error: 'invalid_webhook_test_challenge' }, 400)
    }
    return json({
      event: 'webhook.test',
      challenge,
      message: 'Webhook test berhasil. Tidak ada pembayaran yang diproses.'
    }, 200)
  }

  if (event?.event !== 'payment.paid' || event?.data?.status !== 'PAID') {
    return json({ ok: false, error: 'unsupported_event' }, 400)
  }

  const d = event.data
  const paymentId = typeof d.payment_id === 'string' ? d.payment_id : ''
  const orderId = typeof d.order_id === 'string' ? d.order_id : ''
  const externalReference = typeof d.external_reference === 'string' ? d.external_reference : ''
  const amount = Number(d.amount)
  if (!paymentId || !orderId || !externalReference || !Number.isSafeInteger(amount) ||
      amount <= 0 || d.currency !== 'IDR') {
    return json({ ok: false, error: 'invalid_payment_data' }, 400)
  }

  await ensureSchema(env.DB)
  const bodyHash = await sha256Hex(rawBodyBytes)
  const previous = await env.DB.prepare(`
    SELECT payment_id, body_hash FROM cgs_webhook_events WHERE event_id = ? LIMIT 1
  `).bind(eventId).first()
  if (previous) {
    if (previous.payment_id !== paymentId || previous.body_hash !== bodyHash) {
      return json({ ok: false, error: 'event_id_conflict' }, 409)
    }
    return noContent() // retry delivery yang sama: sudah diproses atomik
  }

  const attempt = await env.DB.prepare(`
    SELECT attempt_id, cgs_payment_id, cgs_order_id, external_reference, amount,
           currency, status, paid_event_id, message
      FROM cgs_payment_attempts
     WHERE cgs_payment_id = ? AND cgs_order_id = ? AND external_reference = ? LIMIT 1
  `).bind(paymentId, orderId, externalReference).first()
  if (!attempt || Number(attempt.amount) !== amount || attempt.currency !== 'IDR') {
    return json({ ok: false, error: 'payment_reference_or_amount_mismatch' }, 409)
  }

  // Pembayaran yang sudah tercatat PAID dan cocok adalah no-op yang aman.
  if (attempt.status === 'PAID') return noContent()

  const paidAt = Number.isFinite(Date.parse(d.paid_at)) ? Date.parse(d.paid_at) : Date.now()
  const now = Date.now()
  try {
    await env.DB.batch([
      env.DB.prepare(`
        UPDATE cgs_payment_attempts
           SET status = 'PAID', paid_at = ?, paid_event_id = ?, updated_at = ?
         WHERE attempt_id = ? AND cgs_payment_id = ? AND cgs_order_id = ?
           AND external_reference = ? AND amount = ? AND currency = 'IDR'
           AND status IN ('CREATING', 'PENDING', 'EXPIRED')
           AND NOT EXISTS (
             SELECT 1 FROM cgs_webhook_events
              WHERE event_id = ? AND (body_hash <> ? OR payment_id <> ?)
           )
      `).bind(paidAt, eventId, now, attempt.attempt_id, paymentId, orderId,
        externalReference, amount, eventId, bodyHash, paymentId),
      env.DB.prepare(`
        INSERT OR IGNORE INTO cgs_webhook_events
          (event_id, delivery_id, payment_id, order_id, body_hash, received_at)
        SELECT ?, ?, ?, ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM cgs_payment_attempts
            WHERE attempt_id = ? AND status = 'PAID' AND paid_event_id = ?
              AND cgs_payment_id = ? AND cgs_order_id = ? AND amount = ?
         )
           AND NOT EXISTS (
             SELECT 1 FROM cgs_webhook_events
              WHERE event_id = ? AND (body_hash <> ? OR payment_id <> ?)
           )
      `).bind(eventId, deliveryId, paymentId, orderId, bodyHash, now, attempt.attempt_id,
        eventId, paymentId, orderId, amount, eventId, bodyHash, paymentId),
      // Hanya masuk ke papan QuranKu setelah attempt menjadi PAID dari event ini.
      // ID `cgs:<payment_id>` mencegah satu payment dihitung dua kali.
      env.DB.prepare(`
        INSERT OR IGNORE INTO donations
          (id, name, unit, quantity, amount, type, is_test, created_at, source, message)
        SELECT 'cgs:' || a.cgs_payment_id, 'Hamba Allah', 'CGS Pay', 1,
               a.amount, 'tip', 0, ?, 'cgs', a.message
          FROM cgs_payment_attempts a
          JOIN cgs_webhook_events e
            ON e.event_id = ? AND e.payment_id = a.cgs_payment_id AND e.body_hash = ?
         WHERE a.attempt_id = ? AND a.status = 'PAID' AND a.paid_event_id = ?
      `).bind(paidAt, eventId, bodyHash, attempt.attempt_id, eventId)
    ])
  } catch {
    // Balas non-2xx agar CGS mencoba lagi; D1.batch menjaga ketiga operasi atomik.
    return json({ ok: false, error: 'database_error' }, 500)
  }

  const committed = await env.DB.prepare(`
    SELECT payment_id, body_hash FROM cgs_webhook_events WHERE event_id = ? LIMIT 1
  `).bind(eventId).first()
  if (committed?.payment_id === paymentId && committed.body_hash === bodyHash) return noContent()

  // Bila pembayaran berubah state secara bersamaan, jangan mengaku sukses:
  // biarkan callback dicoba ulang dan selidiki status D1/CGS.
  return json({ ok: false, error: 'payment_state_conflict' }, 409)
}
```

Sifat penting handler:

- Verifikasi HMAC memakai **raw body** sebelum `JSON.parse`; jangan parse lalu stringify ulang untuk menghitung signature.
- Timestamp dibatasi 5 menit untuk mengurangi replay. `X-CGS-Event-Id` harus sama dengan `event.id`.
- `event_id` dan `body_hash` disimpan secara persisten. CGS mengirim ulang event dengan ID yang sama; handler mengembalikan `204` untuk duplikat yang identik.
- Sebelum `PAID`, cocokkan `payment_id`, `order_id`, `external_reference`, nominal final `amount`, dan `currency`. Jangan membandingkan `amount` dengan `requested_amount` bila CGS menyetujui rounding; yang harus cocok adalah nominal tagihan `amount`.
- `D1.batch()` menggabungkan perubahan status, event, dan donasi. Jika batch gagal, kirim non-2xx agar CGS dapat retry. Jangan kirim `2xx` sebelum transaksi berhasil atau duplikasi identik diketahui.
- Papan QuranKu tetap anonim: contoh menyimpan `Hamba Allah`, `source='cgs'`, nominal aktual, dan pesan yang sudah dibersihkan. `GET /api/donors` tidak perlu membuka nama/nominal.

## 10. Endpoint status minimal untuk frontend

Handler `GET /api/cgs/infaq/status?attempt_id=...` membaca attempt acak dari D1. Untuk respons `202` yang belum siap, ia juga dapat memeriksa payment ID yang tersimpan melalui endpoint status CGS; autentikasi dan validasi ID/nominal harus tetap server-side. Batasi output publik:

```js
import { ensureSchema, json } from '../lib/db.js'

const CGS_BASE = 'https://pay.cgs.my.id'

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ ok: false, error: 'not_configured' }, 503)
  await ensureSchema(env.DB)
  const id = new URL(request.url).searchParams.get('attempt_id') || ''
  if (!/^[a-f0-9]{32}$/.test(id)) return json({ ok: false, error: 'invalid_attempt' }, 400)

  const load = () => env.DB.prepare(`
    SELECT attempt_id, cgs_payment_id, cgs_order_id, status, requested_amount,
           amount, currency, provider_checkout_ready, checkout_url, expires_at, paid_at
      FROM cgs_payment_attempts WHERE attempt_id = ? LIMIT 1
  `).bind(id).first()
  let row = await load()
  if (!row) return json({ ok: false, error: 'not_found' }, 404)

  if (row.status === 'PENDING' && row.cgs_payment_id && !row.provider_checkout_ready && env.CGS_APP_API_KEY) {
    try {
      const response = await fetch(`${CGS_BASE}/api/v1/payments/${encodeURIComponent(row.cgs_payment_id)}`, {
        headers: { authorization: `Bearer ${env.CGS_APP_API_KEY}` },
        signal: AbortSignal.timeout(8000)
      })
      if (response.ok) {
        const cgs = await response.json()
        if (cgs.payment_id !== row.cgs_payment_id || cgs.order_id !== row.cgs_order_id ||
            Number(cgs.amount) !== Number(row.amount) || cgs.currency !== row.currency) {
          return json({ ok: false, error: 'payment_mismatch' }, 502)
        }
        const now = Date.now()
        if (['FAILED', 'EXPIRED', 'CANCELLED'].includes(cgs.status)) {
          const localStatus = cgs.status === 'EXPIRED' ? 'EXPIRED' : 'FAILED'
          await env.DB.prepare(`
            UPDATE cgs_payment_attempts SET status = ?, updated_at = ?
             WHERE attempt_id = ? AND status = 'PENDING'
          `).bind(localStatus, now, id).run()
        } else if (cgs.provider_checkout_ready === true) {
          await env.DB.prepare(`
            UPDATE cgs_payment_attempts
               SET provider_checkout_ready = 1,
                   expires_at = COALESCE(?, expires_at), updated_at = ?
             WHERE attempt_id = ? AND status = 'PENDING'
          `).bind(typeof cgs.expires_at === 'string' ? cgs.expires_at : null, now, id).run()
        }
        row = await load()
      }
    } catch {
      // Gangguan sementara: kembalikan status tersimpan agar frontend dapat polling lagi.
    }
  }

  return json({
    ok: true,
    attempt_id: row.attempt_id,
    status: row.status,
    requested_amount: Number(row.requested_amount),
    amount: row.amount === null ? null : Number(row.amount),
    currency: row.currency,
    provider_checkout_ready: Boolean(row.provider_checkout_ready),
    checkout_url: row.status === 'PENDING' && row.provider_checkout_ready ? row.checkout_url : null,
    expires_at: row.expires_at,
    paid_at: row.paid_at
  })
}
```

Jika request create timeout sebelum `cgs_payment_id` tersimpan, retry `POST /api/cgs/infaq/create` dengan `client_request_key` dan body yang sama dalam retensi CGS 48 jam untuk memulihkan respons idempoten; setelah window lewat, rekonsiliasi dahulu dan jangan retry create secara buta. Setelah ID tersimpan, polling status QuranKu akan melakukan `GET /api/v1/payments/{payment_id}`. Jangan menandai attempt `PAID` dari data browser atau hanya dari `return_url`; transisi `PAID` dan penulisan donasi tetap menunggu webhook HMAC yang terverifikasi. Jangan mengembalikan API key, `whSecret`, instruksi QR, raw webhook, nama, atau pesan donatur.

## 11. Uji dan rollout bertahap

1. **Di repo QuranKu**, implementasikan perubahan pada Worker, D1 `quran`, route create/status/webhook, dan halaman INFAQ sesuai bagian 4–10. Jangan menganggap perubahan dokumen atau deployment CGS Pay otomatis mengubah repository QuranKu.
2. Jalankan unit test/build dan `wrangler dev` dengan D1 lokal **dari repo QuranKu**. Uji HMAC salah, timestamp kedaluwarsa, mismatch ID/nominal, event duplikat, dan D1 error. Untuk `webhook.test`, pastikan route menggemakan challenge setelah validasi signature tetapi tidak membuat/mengubah attempt, payment event, atau donasi.
3. Deploy Worker QuranKu lewat proses rilis **QuranKu**. Pastikan URL/path publik menerima HTTPS `POST` sebelum mengganti URL pada aplikasi CGS. Perubahan Worker ini tidak termasuk deployment repo CGS Payment Hub.
4. Di admin CGS Pay, buka aplikasi QuranKu yang sudah ada, set webhook URL ke route QuranKu yang telah dideploy, lalu jalankan **Tes webhook**. `VERIFIED` hanya membuktikan signed challenge round-trip. Jika muncul `HTTP 400 unsupported_event`, perbaiki dan deploy receiver di repo QuranKu, lalu ulangi tes; jangan lanjut dengan status `UNVERIFIED` atau `FAILED`. Perubahan URL menghapus hasil tes lama.
5. Dari backend QuranKu, uji daftar metode, create, polling status, dan checkout memakai ID metode terkini. Untuk metode non-QRIS, pastikan respons create memiliki `provider_checkout_ready: true`, tombol checkout hanya membuka URL gateway yang di-allowlist, dan settlement tetap menunggu webhook accepted; fixture test CGS bukan bukti transaksi production. Pastikan API key hanya di Worker, URL utama `checkout_url` memakai host `pay.cgs.my.id`, nominal final disetujui sebelum checkout, dan retry dalam retensi CGS 48 jam menggunakan attempt/key/payload yang sama; setelah itu rekonsiliasi sebelum create ulang.
6. Setelah uji internal lulus, lakukan satu transaksi produksi bernilai kecil sesuai konfigurasi provider—jangan mengirim `payment.paid` palsu. Periksa callback di log Worker QuranKu, satu attempt `PAID`, satu event, dan tepat satu donasi. Periksa duplikasi dari `syncSupports`/webhook Trakteer sebelum mempertahankan kedua jalur.
7. Setelah flow dan papan donasi tervalidasi, cutover halaman QuranKu di `src/pages/infaq.js` dari Trakteer langsung ke CGS. Pertahankan route lama hanya untuk transaksi yang masih berjalan/rollback, lalu gate/nonaktifkan ingest dan cron Trakteer untuk pembayaran CGS agar donasi tidak tercatat dua kali. Verifikasi website dan Android Capacitor secara terpisah, lalu perbarui teks, akad, serta kebijakan privasi.

CGS mengirim callback `payment.paid` at-least-once. Jika endpoint QuranKu mengembalikan non-2xx karena gangguan sementara, delivery akan dicoba lagi; deduplikasi `X-CGS-Event-Id` wajib. Untuk HTTP `202`/checkout belum siap, QuranKu polling status CGS server-to-server. Jika POST create timeout sebelum ID tersimpan, ulangi create dengan key dan payload lokal yang sama. Untuk `409 idempotency_conflict` atau attempt `FAILED`/`EXPIRED`, jangan pakai ulang attempt dengan payload berubah—buat attempt/key baru setelah penyebabnya ditangani.

## 12. Error yang umum

| Error / gejala | Tindakan |
|---|---|
| `401 unauthorized` dari create | Pastikan secret API key milik aplikasi QuranKu, tidak dicabut, dan tersimpan di Worker yang benar. |
| `400 unsupported_payment_method` | Ambil ulang `GET /api/cgs/payment-methods`; metode bisa berubah, lalu minta pengguna memilih ulang. |
| `502 trakteer_checkout_unavailable` | Sesi tidak menghasilkan QR inline atau URL pada gateway exact yang di-allowlist. Jangan membuat link provider sendiri; tampilkan alternatif dari daftar terbaru dan ingat bahwa listing upstream tidak menjamin checkout siap. |
| `400 amount_requires_rounding` | Jangan membulatkan diam-diam. Tawarkan nominal akhir kepada pengguna; hanya kirim `rounding: "up"` setelah ada persetujuan dan buat attempt/key baru. |
| `409 idempotency_conflict` | Key lokal yang sama sudah terikat ke payload berbeda. Jangan gunakan ulang key; periksa alur UI lalu buat attempt/key baru. |
| `409 payment_terminal` / `attempt_terminal` | Payment/attempt sudah `FAILED`, `EXPIRED`, atau `CANCELLED`. Jangan gunakan ulang attempt; tangani statusnya dan buat key baru bila pengguna ingin mencoba lagi. |
| `202` atau `provider_checkout_ready: false` | Poll status endpoint QuranKu; Worker memeriksa `GET /api/v1/payments/{payment_id}` dengan API key server-side. Jika create timeout sebelum ID CGS tersimpan, retry create dengan key + body yang sama dalam retensi CGS 48 jam; setelah itu rekonsiliasi dahulu. |
| Webhook `401` | Bandingkan raw body, timestamp, `CGS_WH_SECRET`, dan header `X-CGS-Signature`. Jangan gunakan secret/token webhook Trakteer. |
| Webhook `409` | Periksa payment/order/reference/nominal di D1 dan payload yang ditandatangani. Jangan paksa status jadi `PAID`. |
| Status tetap `PENDING` | Periksa URL webhook di admin CGS, delivery/retry logs, Worker logs, lalu rekonsiliasi server-to-server dengan GET payment CGS. |
| Tes endpoint CGS menampilkan `HTTP 404 not_found` | Request mencapai server, tetapi route `POST` webhook tidak terdaftar/terpetakan pada Worker QuranKu yang sedang dideploy. Cocokkan URL di admin CGS dengan route QuranKu (contoh `POST /api/cgs/webhook`), periksa mapping di `worker/index.js`/Pages Functions, lalu deploy Worker QuranKu. Ini berbeda dari HMAC salah (`401`) atau event belum didukung (`400 unsupported_event`). |
| Tes endpoint CGS menampilkan `HTTP 400 unsupported_event` | Receiver di repo QuranKu masih menolak event selain `payment.paid`. Tambahkan cabang `webhook.test` setelah verifikasi HMAC/event ID dan sebelum akses D1/payment, deploy Worker QuranKu, lalu jalankan tes ulang dari admin CGS. Tidak ada payment palsu yang dikirim. |
| Tes endpoint mendapat 2xx tetapi tetap `FAILED` | Balas JSON dengan `event: "webhook.test"` dan `challenge` yang sama persis dengan request. 2xx kosong atau challenge berbeda tidak dianggap terverifikasi. |
| Status tes kembali `UNVERIFIED` | URL webhook aplikasi CGS berubah; simpan endpoint baru, pastikan receiver QuranKu sudah dideploy, lalu jalankan ulang Tes webhook. Status aplikasi `ACTIVE`/`SUSPENDED` tetap terpisah dari status tes. |
| Callback berulang | Normal. Deduplikasi dengan `X-CGS-Event-Id`; event sama dan body sama harus menjadi no-op `2xx`. |

## Referensi source

- [QuranKu `worker/index.js`](https://github.com/wnr-code/quran-cgs/blob/17c46f8de8e2065e0c43584ea43325ae36b4d8f0/worker/index.js)
- [QuranKu halaman INFAQ](https://github.com/wnr-code/quran-cgs/blob/17c46f8de8e2065e0c43584ea43325ae36b4d8f0/src/pages/infaq.js)
- [QuranKu Trakteer webhook](https://github.com/wnr-code/quran-cgs/blob/17c46f8de8e2065e0c43584ea43325ae36b4d8f0/functions/api/trakteer-webhook.js)
- [QuranKu D1 helper](https://github.com/wnr-code/quran-cgs/blob/17c46f8de8e2065e0c43584ea43325ae36b4d8f0/functions/lib/db.js)
- [QuranKu `/api/cgs/diag` fingerprint (commit yang diperiksa)](https://github.com/wnr-code/quran-cgs/blob/054c26074c3cf62a60341f5e2ebd25326ba3e051/functions/api/cgs-diag.js)
- [Kontrak API & callback CGS](./third-party-integration.md)
- [Quickstart API CGS QuranKu](./quranku-cgs-payment-api.md) (contoh Express generik; untuk Worker gunakan panduan ini)
