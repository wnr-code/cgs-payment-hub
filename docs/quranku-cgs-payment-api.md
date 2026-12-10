# Quickstart API CGS Payment (Node.js/Express Generik)

Panduan API generik untuk menghubungkan backend aplikasi ke CGS Payment Hub. Contoh receiver menggunakan **Node.js + Express**.

> **Untuk source QuranKu saat ini:** implementasinya menggunakan Cloudflare Worker + D1, bukan Express. Gunakan [panduan khusus Cloudflare Worker](quranku-cgs-payment-cloudflare-worker.md) untuk route web/Capacitor, penyimpanan D1, idempotensi, dan verifikasi callback di Worker.
>
> **Penting:** Jangan menaruh `CGS_APP_API_KEY` atau `CGS_WH_SECRET` di browser, aplikasi Android, source publik, atau chat. Keduanya hanya untuk server QuranKu.

## 1. Alur pembayaran

1. Backend QuranKu membaca metode yang tersedia dari CGS.
2. Backend mengambil order dan nominal dari database QuranKu, lalu membuat payment ke CGS.
3. QuranKu menyimpan ID payment/order dan nominal tagihan dari respons.
4. Frontend QuranKu membuka `checkout_url` dari CGS. Jangan mengirim API key ke frontend.
5. CGS mengirim callback HMAC ke webhook QuranKu setelah pembayaran terverifikasi.
6. QuranKu menandai order lunas hanya setelah signature diverifikasi dan event diproses secara idempoten. `return_url` hanya untuk navigasi, bukan bukti pembayaran.

## 2. Siapkan kredensial dan URL webhook

Di admin CGS, buka aplikasi QuranKu yang sudah terdaftar (jangan membuat app duplikat) dan siapkan:

- `CGS_APP_API_KEY` — API key aplikasi QuranKu.
- `CGS_WH_SECRET` — `whSecret` aplikasi untuk memverifikasi callback keluar CGS.
- `CGS_WEBHOOK_URL` — endpoint HTTPS publik QuranKu, misalnya `https://quranku.example.id/api/webhooks/cgs`.
- `CGS_RETURN_URL` — halaman QuranKu setelah checkout, misalnya `https://quranku.example.id/payment/return`.

Atur URL webhook pada konfigurasi aplikasi QuranKu di admin CGS. Simpan kredensial di secret manager/environment server. `X-Webhook-Token` adalah **token ingress Trakteer → CGS**, bukan `CGS_WH_SECRET`; jangan tertukar.

Contoh environment (ganti domain dan isi secret di server, jangan commit file `.env`):

```dotenv
CGS_BASE_URL=https://pay.cgs.my.id
CGS_APP_API_KEY=<API_KEY_APLIKASI_QURANKU>
CGS_WH_SECRET=<WH_SECRET_APLIKASI_QURANKU>
CGS_RETURN_URL=https://quranku.example.id/payment/return
```

API key memilih aplikasi secara otomatis; `app_id` tidak perlu dikirim. Jika credential QuranKu tidak tersedia, gunakan kredensial yang tersimpan di secret manager atau hubungi admin CGS—jangan memakai key aplikasi lain.

## 3. Cek metode pembayaran

Endpoint ini tidak memerlukan API key. Ambil daftar terbaru sebelum menampilkan metode di QuranKu; jangan menganggap semua metode selalu tersedia.

```bash
curl --fail-with-body https://pay.cgs.my.id/api/v1/payment-methods
```

Respons memiliki array `data`. Simpan/pilih nilai `id` dari respons (contoh `qris`) sebagai `payment_method` saat membuat payment.

## 4. Buat payment dari backend QuranKu

### Request cURL untuk uji server

Ganti API key, ID order/attempt, nominal, domain, dan metode sesuai data QuranKu. `amount` harus integer Rupiah. `external_reference` harus unik untuk setiap payment attempt di aplikasi QuranKu.

```bash
curl --fail-with-body -X POST https://pay.cgs.my.id/api/v1/payments/create \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>' \
  -H 'Idempotency-Key: quranku-attempt-<ID_ATTEMPT_UNIK>' \
  -H 'Content-Type: application/json' \
  -d '{
    "amount": 15000,
    "currency": "IDR",
    "payment_method": "qris",
    "external_reference": "QK-<ID_ATTEMPT_UNIK>",
    "description": "Donasi QuranKu order <ID_ORDER>",
    "return_url": "https://quranku.example.id/payment/return"
  }'
```

Ketentuan penting:

- `Idempotency-Key` wajib, 8–128 karakter ASCII tanpa spasi. Retry untuk attempt yang sama harus memakai key **dan payload yang sama**. Untuk attempt pembayaran baru, buat ID attempt, key, dan `external_reference` baru.
- `external_reference` maksimal 128 karakter dan unik per aplikasi.
- `amount` berasal dari order QuranKu di database server, bukan nominal bebas dari browser. Mata uang saat ini `IDR`.
- `payment_method` harus berasal dari `GET /api/v1/payment-methods`. Jika kosong, metode default API adalah `qris`.
- Pembulatan harga Trakteer mengikuti harga unit kreator aktif, bukan kelipatan universal. Kirim `"rounding": "up"` hanya jika pelanggan sudah menyetujui nominal akhir. Simpan dan tampilkan `requested_amount` serta `amount` dari respons.
- `return_url` opsional; jika dikirim, harus HTTPS dengan hostname publik.

### Contoh fungsi Node.js

Panggil fungsi ini **di backend** setelah QuranKu memastikan pengguna berhak membayar order tersebut. `order` dan `attempt` harus diambil dari database QuranKu. Buat satu record attempt di QuranKu sebelum mengirim request; ulangi attempt yang sama dengan key/payload sama bila terjadi timeout.

```js
import { createHash } from 'node:crypto';

const CGS_BASE_URL = process.env.CGS_BASE_URL || 'https://pay.cgs.my.id';
const CGS_APP_API_KEY = process.env.CGS_APP_API_KEY;
const CGS_RETURN_URL = process.env.CGS_RETURN_URL;

function cgsAttemptIdentifiers(attemptId) {
  // Stabil untuk retry dan hanya berisi karakter yang aman bagi header/reference.
  const hash = createHash('sha256').update(String(attemptId)).digest('hex');
  return {
    idempotencyKey: `quranku-${hash}`,
    externalReference: `QK-${hash.toUpperCase()}`,
  };
}

export async function createQurankuCheckout(order, attempt) {
  if (!CGS_APP_API_KEY) throw new Error('CGS_APP_API_KEY belum dikonfigurasi');
  if (!Number.isSafeInteger(order.totalIdr) || order.totalIdr <= 0) {
    throw new Error('Nominal order QuranKu harus integer IDR positif');
  }

  const { idempotencyKey, externalReference } = cgsAttemptIdentifiers(attempt.id);
  const payload = {
    amount: order.totalIdr, // hitung/ambil dari database server QuranKu
    currency: 'IDR',
    payment_method: attempt.paymentMethod || 'qris', // validasi dari GET /api/v1/payment-methods
    external_reference: externalReference,
    description: `QuranKu order ${order.id}`,
    return_url: CGS_RETURN_URL,
    // Aktifkan hanya bila QuranKu sudah meminta persetujuan pembulatan:
    // rounding: 'up',
  };

  const response = await fetch(`${CGS_BASE_URL}/api/v1/payments/create`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${CGS_APP_API_KEY}`,
      'idempotency-key': idempotencyKey,
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.error?.message || `CGS API HTTP ${response.status}`);
  }
  if (!data.checkout_url || !data.payment_id || !data.order_id) {
    throw new Error('Respons CGS belum berisi checkout/payment ID yang diperlukan');
  }

  // Implementasikan dengan ORM/database QuranKu Anda.
  // Simpan attempt.id, data.payment_id, data.order_id, data.reference_code,
  // data.amount, data.requested_amount, data.status, dan data.checkout_url.
  await saveCgsPaymentAttempt({
    qurankuOrderId: order.id,
    attemptId: attempt.id,
    cgsPaymentId: data.payment_id,
    cgsOrderId: data.order_id,
    referenceCode: data.reference_code,
    billedAmountIdr: data.amount,
    requestedAmountIdr: data.requested_amount,
    status: data.status,
    checkoutUrl: data.checkout_url,
  });

  return {
    checkoutUrl: data.checkout_url,
    paymentId: data.payment_id,
    orderId: data.order_id,
    billedAmountIdr: data.amount,
    requestedAmountIdr: data.requested_amount,
    status: data.status,
    providerCheckoutReady: data.provider_checkout_ready,
  };
}
```

`saveCgsPaymentAttempt()` adalah placeholder: hubungkan ke database QuranKu. Jika respons HTTP `202` atau `provider_checkout_ready` masih `false`, pertahankan ID attempt yang sama dan lakukan polling/retry sesuai respons—jangan membuat order attempt duplikat.

### Kirim URL checkout ke frontend QuranKu

Backend QuranKu sebaiknya mengembalikan hanya URL/ID yang diperlukan kepada browser, bukan API key atau `whSecret`:

```js
const checkout = await createQurankuCheckout(order, attempt);
res.json({
  checkout_url: checkout.checkoutUrl,
  payment_id: checkout.paymentId,
  amount: checkout.billedAmountIdr,
});
```

Frontend QuranKu dapat membuka `checkout_url` di tab/halaman pembayaran. Jangan mengarahkan pelanggan langsung ke URL Trakteer dan jangan menandai lunas dari hasil redirect.

## 5. Cek status dan rekonsiliasi

Gunakan webhook sebagai notifikasi cepat. Backend QuranKu dapat mengecek ulang status ke CGS:

```bash
curl --fail-with-body 'https://pay.cgs.my.id/api/v1/payments/<CGS_PAYMENT_ID>' \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>'

curl --fail-with-body 'https://pay.cgs.my.id/api/v1/orders/<CGS_ORDER_ID>/status' \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>'
```

Status final harus dibaca dari API atau callback server yang terverifikasi. Kembali ke `return_url`, parameter browser, screenshot, atau status yang dikirim frontend bukan bukti pembayaran.

Error yang umum:

| Kode | Tindakan |
|---|---|
| `401 unauthorized` | Pastikan API key milik aplikasi QuranKu dan status app aktif. |
| `400 unsupported_payment_method` | Ambil ulang `GET /api/v1/payment-methods` dan pilih ID yang tersedia. |
| `400 amount_requires_rounding` | Sesuaikan nominal atau kirim `rounding: "up"` setelah persetujuan pelanggan. |
| `409 idempotency_conflict` | Key yang sama dipakai dengan payload berbeda; gunakan attempt/key baru. |
| `409 external_reference_conflict` | Reference sudah dipakai; buat reference baru untuk attempt baru. |

## 6. Terima callback HMAC dari CGS

Set URL HTTPS publik endpoint ini pada aplikasi QuranKu di admin CGS, misalnya `/api/webhooks/cgs`. CGS mengirim `POST application/json` dengan header:

```text
X-CGS-Event-Id: cgs_<event-id>
X-CGS-Delivery-Id: <delivery-id>
X-CGS-Timestamp: <unix-seconds>
X-CGS-Signature: sha256=<64-character-hex>
```

Signature dibuat dari **raw HTTP body**:

```text
hex(HMAC-SHA256(CGS_WH_SECRET, X-CGS-Timestamp + "." + RAW_HTTP_BODY))
```

Contoh receiver Express (pasang route raw ini **sebelum** `express.json()`):

```js
import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';

const app = express();
const CGS_WH_SECRET = process.env.CGS_WH_SECRET;
const MAX_CLOCK_SKEW_SECONDS = 300;

function verifyCgsSignature(rawBody, timestamp, signatureHeader) {
  if (!CGS_WH_SECRET || !/^\d{10}$/.test(timestamp || '')) return false;
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds) || Math.abs(Date.now() / 1000 - seconds) > MAX_CLOCK_SKEW_SECONDS) return false;
  const match = /^sha256=([a-f0-9]{64})$/i.exec(signatureHeader || '');
  if (!match) return false;

  const expected = createHmac('sha256', CGS_WH_SECRET)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest();
  const supplied = Buffer.from(match[1], 'hex');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

app.post('/api/webhooks/cgs', express.raw({ type: 'application/json', limit: '64kb' }), async (req, res) => {
  const rawBody = req.body.toString('utf8');
  const timestamp = req.get('x-cgs-timestamp') || '';
  const signature = req.get('x-cgs-signature') || '';
  const eventId = req.get('x-cgs-event-id') || '';

  if (!verifyCgsSignature(rawBody, timestamp, signature)) return res.sendStatus(401);
  if (!eventId || eventId.length > 200) return res.sendStatus(400);

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return res.sendStatus(400);
  }
  if (event.id !== eventId || event.event !== 'payment.paid' || event.data?.status !== 'PAID') {
    return res.sendStatus(400);
  }

  try {
    // Buat fungsi ini memakai transaksi database QuranKu:
    // 1) verifikasi payment/order ID dan nominal cocok dengan attempt lokal;
    // 2) insert eventId ke tabel dengan UNIQUE constraint;
    // 3) update order menjadi PAID hanya bila eventId baru dan attempt masih valid.
    // Insert event + update order harus atomik. Event duplikat = no-op.
    await markQurankuOrderPaidOnce(eventId, event.data);
    return res.sendStatus(204);
  } catch (error) {
    console.error('Pemrosesan callback CGS gagal', error);
    return res.sendStatus(500); // Non-2xx meminta CGS mencoba ulang.
  }
});

app.use(express.json()); // middleware JSON umum dipasang setelah route webhook raw
```

`X-CGS-Event-Id` tetap sama saat retry dan harus disimpan dengan unique constraint. `X-CGS-Timestamp`/signature dapat berubah pada setiap retry. Balas `2xx` setelah event aman diproses atau duplikatnya dikenali; balas non-`2xx` bila ada kegagalan sementara.

## 7. Checklist sebelum production

- [ ] API key dan `whSecret` tersimpan di secret manager/environment backend QuranKu.
- [ ] Endpoint callback QuranKu dapat diakses publik melalui HTTPS dan sama dengan URL di admin CGS.
- [ ] Order/nominal diambil dari database server, bukan dipercaya dari request browser.
- [ ] Satu payment attempt memiliki key idempotensi dan `external_reference` unik yang stabil.
- [ ] QuranKu menyimpan ID/nominal dari respons dan menampilkan amount tagihan final kepada pelanggan.
- [ ] HMAC diverifikasi terhadap raw body; `eventId` diproses sekali dalam transaksi database.
- [ ] Status `PAID` dikonfirmasi dari webhook terverifikasi atau status API, bukan dari redirect.
- [ ] Uji transaksi kecil yang disetujui sebelum diandalkan untuk produksi.

> Catatan provider: integrasi Trakteer memakai client komunitas dan payload field biaya belum dikonfirmasi dari kontrak resmi. Sebelum mengandalkan settlement untuk transaksi live, lakukan uji terkontrol dan verifikasi makna `amount`, `price`, serta `net_amount`.

## 8. Jika QuranKu tidak memakai Node.js

Endpoint/format API sama, tetapi contoh kode Node.js perlu diterjemahkan ke framework QuranKu (misalnya Laravel/PHP, Next.js, atau backend lain). Jangan menjalankan request `POST /payments/create` langsung dari browser; letakkan pada server agar API key tetap rahasia.
