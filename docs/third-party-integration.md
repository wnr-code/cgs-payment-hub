# Panduan Integrasi API Zevo Pay

Panduan ini ditujukan bagi pengembang aplikasi yang telah terdaftar di Zevo Pay. API menggunakan HTTPS dan JSON, sehingga dapat diintegrasikan dari berbagai bahasa dan platform. Gunakan salah satu base URL transaksi: `https://pay.cgs.my.id` atau `https://pay.zevo.biz.id`; keduanya menuju layanan yang sama, dan `checkout_url` mengikuti host pada request.

## Konsep integrasi

Zevo Pay adalah layanan pembayaran berbasis API, bukan library yang perlu ditanam di website atau aplikasi Android. Aplikasi klien dapat berupa website, PWA, Android APK, TWA, atau aplikasi lintas platform.

```text
Website / PWA / Android / Flutter
              │
              ▼
       Backend aplikasi Anda ───────► API Zevo Pay
              ▲                              │
              └──── callback terverifikasi ──┘

Aplikasi klien membuka `checkout_url` yang dikembalikan API.
```

Kunci API dan secret callback hanya digunakan di backend aplikasi. Jangan menaruhnya pada JavaScript browser, PWA, APK, atau aplikasi mobile.

## Mode uji (Sandbox) tanpa transaksi uang nyata

Setiap aplikasi baru dan aplikasi yang sudah terdaftar tetap berada di environment **live** secara default. Untuk menguji integrasi, buka detail aplikasi pada dashboard dan pilih **Aktifkan mode uji**. Ini membuat record aplikasi sandbox serta kredensial terpisah; bukan toggle yang mengubah kredensial live.

- API key uji berawalan `cgs_test_` dan secret callback uji `cgs_test_whsec_`. Simpan sebagai `CGS_TEST_APP_API_KEY` dan `CGS_TEST_WH_SECRET` di backend pengembangan/staging saja. Penerbitan ulang mencabut API key sandbox lama, tetapi tidak mengubah kredensial live.
- Gunakan base URL serta format API yang sama. `POST /api/v1/payments/create` membuat intent simulator; jalur tersebut tidak meminta sesi ke Trakteer, Xendit, Midtrans, atau gateway lain.
- Checkout menampilkan **MODE UJI — TANPA UANG NYATA**. Dari halaman itu pilih simulasi berhasil, gagal, atau kedaluwarsa untuk menguji pembaruan status.
- Callback opsional hanya dikirim untuk hasil simulasi **berhasil (PAID)**, ke URL sandbox tersendiri yang diatur pada detail aplikasi. Hasil FAILED/EXPIRED hanya memperbarui status. Gunakan endpoint HTTPS staging, bukan pemroses invoice live. Signature menggunakan `CGS_TEST_WH_SECRET`; event pembayaran sandbox membawa `environment: "sandbox"` dan `test_mode: true`.
- Arahkan callback uji hanya ke staging dengan database uji terpisah. Jangan pasang `CGS_TEST_WH_SECRET` pada production; receiver production tidak akan menerima callback uji, dan tidak boleh menandai pesanan live lunas dari event berlabel Sandbox.
- Order, pembayaran, event, dan delivery sandbox tetap terpisah. Ringkasan, daftar pembayaran, laporan, dan pemantauan webhook live hanya memuat environment live.

Contoh membuat checkout uji dari backend:

```bash
curl --fail-with-body -X POST https://pay.cgs.my.id/api/v1/payments/create \
  -H 'Authorization: Bearer $CGS_TEST_APP_API_KEY' \
  -H 'Idempotency-Key: sandbox-try-001' \
  -H 'Content-Type: application/json' \
  -d '{"amount":15000,"currency":"IDR","payment_method":"qris","external_reference":"TEST-ORDER-001","description":"Pesanan uji"}'
```

Respons sandbox menandai `environment: "sandbox"` dan `test_mode: true`; simpan ID transaksi dan `checkout_url` pada backend seperti biasa, lalu gunakan tombol simulasi pada checkout untuk memilih hasil.

## 1. Persiapan

1. Daftarkan aplikasi melalui pengelola Zevo Pay dan dapatkan kredensial untuk aplikasi tersebut.
2. Simpan kunci API dan secret callback pada konfigurasi backend, bukan pada kode klien.
3. Siapkan endpoint HTTPS yang dapat dijangkau secara publik untuk menerima callback pembayaran.
4. Buat satu identitas transaksi/attempt yang unik untuk setiap pembayaran baru. Gunakan identitas yang sama saat mengulang request pembayaran yang sama.

## 2. Ambil metode pembayaran

Daftar metode dapat berubah. Ambil daftar terbaru dari backend sebelum menampilkan pilihan kepada pelanggan.

```bash
curl --fail-with-body https://pay.cgs.my.id/api/v1/payment-methods
```

Bentuk respons:

```json
{
  "data": [
    {
      "id": "<ID_METODE>",
      "label": "<NAMA_METODE>",
      "status": "available",
      "description": "<KETERANGAN>",
      "group_label": "<KATEGORI>",
      "gateway": "<GATEWAY>",
      "min_price": 1000,
      "max_price": null,
      "fee": null,
      "fee_percent": null
    }
  ]
}
```

Gunakan `id` persis seperti yang dikembalikan API. Daftar default hanya berisi metode berstatus `available`; `?include_unavailable=true` juga menyertakan metode `disabled` yang didukung. Jangan menampilkan metode yang tidak tersedia untuk checkout. Endpoint ini tidak memerlukan kunci aplikasi, tetapi pemanggilan dari browser sebaiknya melalui backend aplikasi agar klien tetap memakai satu jalur integrasi.

## 3. Buat pembayaran

Endpoint: `POST https://pay.cgs.my.id/api/v1/payments/create`

Header wajib:

```http
Authorization: Bearer <CGS_APP_API_KEY>
Idempotency-Key: attempt-<ID_ATTEMPT_UNIK>
Content-Type: application/json
```

Contoh request:

```bash
curl --fail-with-body -X POST https://pay.cgs.my.id/api/v1/payments/create \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>' \
  -H 'Idempotency-Key: attempt-INV-2026-0042' \
  -H 'Content-Type: application/json' \
  -d '{
    "amount": 15000,
    "currency": "IDR",
    "payment_method": "<ID_METODE_DARI_DAFTAR>",
    "external_reference": "INV-2026-0042",
    "description": "Pesanan INV-2026-0042",
    "return_url": "https://app.example.com/payment/return"
  }'
```

Nominal contoh `15000` harus sesuai kelipatan unit aktif aplikasi. Jika API mengembalikan `amount_requires_rounding`, minta persetujuan pelanggan sebelum mengirim ulang dengan `"rounding": "up"`; gunakan `Idempotency-Key` baru untuk body berbeda dan `external_reference` baru bila membuat attempt baru, lalu tampilkan `amount` hasil API. Jangan membulatkan secara otomatis tanpa persetujuan.

Ketentuan utama:

- `currency` yang didukung hanya `IDR`.
- `amount` berupa bilangan bulat Rupiah (IDR), antara Rp1 dan Rp10.000.000; metode tertentu juga memiliki batas minimum/maksimum dari daftar. Nominal harus sesuai kelipatan unit pembayaran aplikasi. Jika tidak sesuai, API mengembalikan `amount_requires_rounding`.
- `payment_method` harus berasal dari daftar metode terbaru. Metode tertentu dapat meminta field tambahan seperti `phone` atau `cashtag`; hanya kirim field yang diwajibkan metode tersebut.
- `Idempotency-Key` wajib berisi 8–128 karakter ASCII tanpa spasi. Dalam 48 jam, retry harus menggunakan key dan body yang sama. Gunakan key baru untuk attempt pembayaran baru.
- `external_reference` opsional, maksimal 128 karakter, dan harus unik untuk aplikasi Anda.
- `description` opsional, maksimal 250 karakter.
- `return_url` opsional. Jika digunakan, gunakan URL HTTPS pada domain publik. Redirect kembali bukan bukti pembayaran.
- `support_message` opsional, maksimal 500 karakter. Admin harus mengaktifkan pengaturan Trakteer per aplikasi dan switch Support Message di Bridge. Jika dikirim, teks ini menggantikan teks default aplikasi untuk payment tersebut; jika dihilangkan, digunakan teks default, lalu pesan acak hanya bila switch acaknya aktif. Kirim string kosong (`"support_message": ""`) untuk meniadakan teks default/acak pada payment itu. Zevo Pay tetap menambahkan footer identitas aplikasi dan kode referensi agar webhook dapat mengorelasikan payment.
- Di Bridge, pengaturan Trakteer per aplikasi mati secara default; nilai lama tetap digunakan sampai admin mengaktifkannya. Switch nama acak dan pesan acak juga mati secara default. Saat fitur aktif, footer berbentuk `Support: <nama aplikasi> | <kode referensi>`; parser webhook tetap menerima pesan lama berbentuk `[KODE]`.
- Kirim `rounding: "up"` hanya setelah pelanggan menyetujui pembulatan. Jika `amount` dan `requested_amount` berbeda, jelaskan nominal transaksi Zevo Pay (`amount`) kepada pelanggan sebelum checkout. `payment_instructions.total_price` dan `estimated_fee` hanyalah perkiraan biaya; ikuti nominal pada QR atau halaman pembayaran untuk jumlah akhir.

Contoh respons berhasil:

```json
{
  "payment_id": "pay_example",
  "order_id": "ord_example",
  "amount": 15000,
  "requested_amount": 15000,
  "currency": "IDR",
  "status": "PENDING",
  "checkout_url": "https://pay.cgs.my.id/checkout/<TOKEN>"
}
```

Pembuatan pertama merespons HTTP `201`; retry identik umumnya mengembalikan HTTP `200` (atau `202` jika sesi masih dibuat). Simpan `payment_id` dan `order_id` pada sistem aplikasi Anda. Kirim `checkout_url` dari respons kepada klien; jangan membuat URL checkout sendiri.

### Backend Node.js

Simpan `CGS_APP_API_KEY` sebagai konfigurasi rahasia backend. Contoh berikut menganggap data pesanan, `attemptId`, dan `paymentMethodId` sudah diverifikasi oleh server aplikasi serta metode pilihan tidak memerlukan field tambahan. Tangani `amount_requires_rounding` dengan meminta persetujuan pelanggan; jangan otomatis membulatkan.

```js
const CGS_BASE_URL = 'https://pay.cgs.my.id';
const CGS_APP_API_KEY = process.env.CGS_APP_API_KEY;

export async function createCgsCheckout(order) {
  if (!CGS_APP_API_KEY) throw new Error('Konfigurasi pembayaran belum tersedia');

  const response = await fetch(CGS_BASE_URL + '/api/v1/payments/create', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + CGS_APP_API_KEY,
      'idempotency-key': 'attempt-' + order.attemptId,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      amount: order.amountIdr,
      currency: 'IDR',
      payment_method: order.paymentMethodId,
      external_reference: order.externalReference,
      description: 'Pesanan ' + order.displayId,
      return_url: 'https://app.example.com/payment/return',
    }),
  });

  const body = await response.json();
  if (!response.ok) {
    if (body?.error?.code === 'amount_requires_rounding') {
      throw new Error('Nominal perlu disesuaikan; minta persetujuan pelanggan sebelum pembulatan.');
    }
    throw new Error(body?.error?.message || 'Permintaan pembayaran gagal');
  }
  if (!body.checkout_url) throw new Error('URL checkout tidak tersedia');

  return {
    paymentId: body.payment_id,
    orderId: body.order_id,
    amount: body.amount,
    checkoutUrl: body.checkout_url,
  };
}
```

### Backend Kotlin dengan Ktor

Contoh ini berjalan pada backend Kotlin, bukan di APK, dan mengasumsikan metode pilihan tidak memerlukan field tambahan. Sesuaikan model `Order` dengan aplikasi Anda. Gunakan Ktor Client dengan dukungan JSON dan Kotlin serialization.

```kotlin
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.engine.cio.CIO
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.request.*
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.json
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class CgsCreateRequest(
    val amount: Int,
    val currency: String = "IDR",
    @SerialName("payment_method") val paymentMethod: String,
    @SerialName("external_reference") val externalReference: String,
    val description: String,
    @SerialName("return_url") val returnUrl: String,
)

@Serializable
data class CgsCreateResponse(
    @SerialName("payment_id") val paymentId: String,
    @SerialName("order_id") val orderId: String,
    val amount: Int,
    @SerialName("requested_amount") val requestedAmount: Int,
    val status: String,
    @SerialName("checkout_url") val checkoutUrl: String,
)

private val cgsClient = HttpClient(CIO) {
    install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true }) }
}

suspend fun createCgsCheckout(order: Order): CgsCreateResponse {
    val apiKey = System.getenv("CGS_APP_API_KEY")
        ?: error("Konfigurasi pembayaran belum tersedia")
    val response = cgsClient.post("https://pay.cgs.my.id/api/v1/payments/create") {
        header(HttpHeaders.Authorization, "Bearer " + apiKey)
        header("Idempotency-Key", "attempt-" + order.attemptId)
        contentType(ContentType.Application.Json)
        setBody(CgsCreateRequest(
            amount = order.amountIdr,
            paymentMethod = order.paymentMethodId,
            externalReference = order.externalReference,
            description = "Pesanan " + order.displayId,
            returnUrl = "https://app.example.com/payment/return",
        ))
    }
    if (!response.status.isSuccess()) error("Permintaan pembayaran gagal: " + response.status.value)
    return response.body()
}
```

Gunakan key dan `external_reference` yang stabil untuk satu attempt. Untuk request pembayaran yang benar-benar baru, buat attempt, key, dan reference baru.

## 4. Hubungkan website dan aplikasi mobile

Semua contoh klien di bawah memanggil endpoint backend milik aplikasi Anda. Backend aplikasi yang menghubungi API Zevo Pay dan mengembalikan `checkout_url`.

### React di browser

```jsx
export async function loadPaymentMethods() {
  const response = await fetch('/api/payments/methods');
  if (!response.ok) throw new Error('Metode pembayaran tidak tersedia');
  return response.json();
}

export async function pay(orderId, paymentMethodId) {
  const response = await fetch('/api/payments/create', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ order_id: orderId, payment_method: paymentMethodId }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body?.message || 'Checkout gagal dibuat');
  window.location.assign(body.checkout_url);
}
```

`/api/payments/methods` dan `/api/payments/create` pada contoh adalah route backend aplikasi Anda, bukan endpoint Zevo Pay. Jangan memasukkan API key Zevo Pay ke bundle React.

### Android native dengan Kotlin

Arahkan Retrofit ke backend aplikasi Anda, misalnya `https://app.example.com/`. Backend membuat pembayaran ke Zevo Pay dan mengirim kembali URL checkout.

```kotlin
import android.app.Activity
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import com.google.gson.annotations.SerializedName
import retrofit2.http.Body
import retrofit2.http.Header
import retrofit2.http.POST

data class CreateCheckoutRequest(
    @SerializedName("order_id") val orderId: String,
    @SerializedName("payment_method") val paymentMethodId: String,
)

data class CreateCheckoutResponse(
    @SerializedName("checkout_url") val checkoutUrl: String,
)

interface MerchantApi {
    @POST("api/payments/create")
    suspend fun createCheckout(
        @Header("Authorization") appAuth: String,
        @Body request: CreateCheckoutRequest,
    ): CreateCheckoutResponse
}

suspend fun openCheckout(activity: Activity, orderId: String, methodId: String, appSessionToken: String) {
    val result = merchantApi.createCheckout(
        "Bearer " + appSessionToken,
        CreateCheckoutRequest(orderId, methodId),
    )
    val checkout = Uri.parse(result.checkoutUrl)
    require(checkout.scheme == "https")
    CustomTabsIntent.Builder().build().launchUrl(activity, checkout)
}
```

Paket APK tidak menyimpan API key Zevo Pay atau secret callback. Distribusikan APK yang sudah ditandatangani melalui kanal resmi aplikasi Anda.

### Flutter

Paket contoh: `http` dan `url_launcher`. Token sesi pada contoh adalah autentikasi pengguna ke backend aplikasi Anda, bukan API key Zevo Pay.

```dart
import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:url_launcher/url_launcher.dart';

Future<void> startCheckout({
  required String orderId,
  required String paymentMethodId,
  required String appSessionToken,
}) async {
  final response = await http.post(
    Uri.parse('https://app.example.com/api/payments/create'),
    headers: {
      'content-type': 'application/json',
      'authorization': 'Bearer ' + appSessionToken,
    },
    body: jsonEncode({
      'order_id': orderId,
      'payment_method': paymentMethodId,
    }),
  );
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw Exception('Checkout gagal dibuat');
  }
  final data = jsonDecode(response.body) as Map<String, dynamic>;
  final checkout = Uri.parse(data['checkout_url'] as String);
  if (checkout.scheme != 'https') throw Exception('URL checkout tidak valid');
  await launchUrl(checkout, mode: LaunchMode.externalApplication);
}
```

Pola yang sama berlaku untuk Kotlin, Flutter, React, PHP, Python, Java, atau stack lain: kredensial disimpan di backend, lalu aplikasi klien membuka URL checkout yang dikembalikan backend.

## 5. Daftar dan periksa status pembayaran

Untuk membaca pembayaran milik aplikasi, backend mengirim kunci API pada setiap request. Daftar pembayaran menerima `limit` (default 25, maksimum 100) dan filter `status` (`PENDING`, `PAID`, `EXPIRED`, `CANCELLED`, atau `FAILED`):

```bash
curl --fail-with-body 'https://pay.cgs.my.id/api/v1/payments?limit=25&status=PAID' \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>'
```

Untuk membaca satu pembayaran atau status pesanan:

```bash
curl --fail-with-body https://pay.cgs.my.id/api/v1/payments/<PAYMENT_ID> \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>'

curl --fail-with-body https://pay.cgs.my.id/api/v1/orders/<ORDER_ID>/status \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>'
```

Status dari redirect, query string, screenshot, atau aplikasi klien tidak membuktikan pembayaran. Gunakan callback terverifikasi atau endpoint status.

### Batalkan pembayaran

#### Kegunaan dan alur yang disarankan

Gunakan cancel ketika backend memutuskan **payment attempt** tidak lagi boleh diteruskan, misalnya pelanggan membatalkan pesanan sebelum pembayaran terkonfirmasi, stok/slot sudah tidak tersedia, atau aplikasi mengganti attempt yang masih `PENDING`. Panggil endpoint dari backend setelah memeriksa hak pelanggan dan status order; jangan kirim API key ke browser, PWA, APK, atau aplikasi mobile.

Setelah menerima `200`, hentikan alur checkout Zevo Pay untuk attempt tersebut dan tandai attempt sebagai `CANCELLED` di sistem aplikasi. Pelepasan stok/reservasi dan pembatalan order adalah aturan bisnis aplikasi Anda sendiri. Jangan gunakan endpoint ini untuk membatalkan payment yang sudah `PAID`, meminta refund, atau memastikan transaksi provider berhenti.

Backend aplikasi dapat menutup checkout Zevo Pay untuk payment yang masih berstatus `PENDING` dan belum melewati `expires_at`:

```bash
curl --fail-with-body -X POST https://pay.cgs.my.id/api/v1/payments/<PAYMENT_ID>/cancel \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>'
```

Endpoint ini hanya menerima API key milik aplikasi dan environment yang memiliki payment tersebut. Body dan `Idempotency-Key` tidak diperlukan; keamanan retry dijaga oleh transisi status atomik. Respons HTTP `200` memuat status dan waktu pembatalan:

```json
{
  "payment_id": "pay_example",
  "order_id": "ord_example",
  "status": "CANCELLED",
  "cancelled_at": "2026-12-09T10:00:00.000Z",
  "already_cancelled": false,
  "cancellation_scope": "local_only",
  "provider_session_revoked": false,
  "refund_issued": false,
  "environment": "live"
}
```

`already_cancelled: false` berarti request ini melakukan transisi; retry saat payment masih `CANCELLED` mengembalikan HTTP `200` dengan `already_cancelled: true` tanpa mengulang perubahan. Jika callback provider sudah merekonsiliasi payment menjadi `PAID` sebelum retry berikutnya, cancel mengembalikan `409` dan status `PAID` yang terbaru.

Untuk payment yang sudah berstatus `PAID`, `EXPIRED`, atau `FAILED`, API mengembalikan HTTP `409` dengan `error.code: "payment_not_cancellable"`, `payment_id`, dan status saat ini. Jika payment masih tercatat `PENDING` tetapi waktu `expires_at` sudah lewat, request cancel membantu menutupnya sebagai `EXPIRED`, lalu mengembalikan `409`. Payment milik aplikasi/environment lain tidak diungkapkan dan menghasilkan `404`. Contoh bentuk respons conflict:

```json
{
  "error": {
    "code": "payment_not_cancellable",
    "message": "Payment berstatus PAID dan tidak dapat dibatalkan."
  },
  "payment_id": "pay_example",
  "order_id": "ord_example",
  "status": "PAID",
  "cancelled_at": null,
  "request_id": "<REQUEST_ID>",
  "environment": "live"
}
```

Setelah cancel, `GET /api/v1/payments/<PAYMENT_ID>` dan endpoint checkout menampilkan status `CANCELLED`; `payment_instructions` tidak lagi ditampilkan dan `provider_checkout_ready` bernilai `false`. Ini menutup checkout Zevo Pay saja. Sesi provider tidak dicabut dan refund tidak dilakukan. API juga tidak otomatis melepas stok, membatalkan order bisnis, atau mengembalikan uang—semua itu tetap menjadi kebijakan aplikasi.

Payment berlaku 30 menit sejak dibuat; Cron yang sudah ada memeriksa payment `PENDING` setiap menit. Auto-expire tetap bekerja terpisah dari cancel manual.

#### Pembayaran terlambat setelah cancel

Pelanggan mungkin sudah membuka halaman provider atau memindai QR sebelum aplikasi mengirim cancel. Karena sesi provider dapat tetap menerima pembayaran, callback provider `PAID` yang terautentikasi dan cocok dengan payment/reference, jumlah tertagih, serta mata uang dapat merekonsiliasi payment `CANCELLED` kembali menjadi `PAID`, meskipun `expires_at` sudah lewat. Payment yang `EXPIRED` atau `FAILED` tidak masuk aturan rekonsiliasi ini.

Setelah rekonsiliasi, Zevo Pay mengantrekan callback keluar `payment.paid` seperti settlement biasa. Receiver aplikasi harus memproses `payment.paid` secara idempoten dan memeriksa status API; jangan mengabaikan event hanya karena order lokal sebelumnya ditandai batal. Jika barang/slot sudah dilepas atau tidak lagi tersedia, aplikasi harus menjalankan kebijakan bisnisnya sendiri untuk memenuhi order atau menangani kasus tersebut. Cancel Zevo Pay bukan refund dan tidak mengirim event keluar `payment.cancelled`.

## 6. Terima callback pembayaran

Daftarkan URL HTTPS backend aplikasi Anda sebagai tujuan callback. Zevo Pay menandatangani raw body menggunakan `whSecret` milik aplikasi. Simpan secret itu hanya di backend; `CGS_WH_SECRET` pada contoh adalah nama variabel lingkungan pilihan Anda.

Header callback:

```http
X-CGS-Event-Id: cgs_<EVENT_ID>
X-CGS-Delivery-Id: <DELIVERY_ID>
X-CGS-Timestamp: <UNIX_SECONDS>
X-CGS-Signature: sha256=<64_HEX>
```

Rumus tanda tangan:

```text
hex(HMAC-SHA256(CGS_WH_SECRET, timestamp + "." + raw_body))
```

Contoh event pembayaran:

```json
{
  "id": "cgs_<EVENT_ID>",
  "event": "payment.paid",
  "data": {
    "payment_id": "pay_example",
    "order_id": "ord_example",
    "reference_code": "APP-1A2B3C4D5E",
    "external_reference": "INV-2026-0042",
    "amount": 15000,
    "requested_amount": 15000,
    "currency": "IDR",
    "status": "PAID",
    "provider_reference": "<REFERENSI_PROVIDER>",
    "paid_at": "2026-12-09T10:00:00.000Z"
  }
}
```

Gunakan raw body persis seperti diterima, validasi timestamp, bandingkan signature secara constant-time, dan proses setiap `X-CGS-Event-Id` maksimal satu kali. Event `webhook.test` adalah pemeriksaan endpoint, bukan pembayaran; balas JSON yang mengembalikan `event` dan `challenge` yang sama. Balas 2xx setelah callback berhasil diproses atau dikenali sebagai duplikat.

### Receiver Node.js / Express

Pasang handler raw body sebelum `express.json()` pada route webhook. Implementasikan `processPaymentEventOnce` sebagai pemrosesan idempoten: catat event ID secara unik dan perbarui pesanan secara atomik.

```js
import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';

const app = express();
const secret = process.env.CGS_WH_SECRET;

function verifySignature(rawBody, timestamp, signatureHeader) {
  if (!secret || !/^\d{10}$/.test(timestamp || '')) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const match = /^sha256=([a-f0-9]{64})$/i.exec(signatureHeader || '');
  if (!match) return false;
  const expected = createHmac('sha256', secret)
    .update(timestamp + '.', 'utf8')
    .update(rawBody)
    .digest();
  const received = Buffer.from(match[1], 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

app.post('/webhooks/cgs', express.raw({ type: 'application/json', limit: '64kb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body)) return res.sendStatus(400);
  const rawBody = req.body; // Buffer asli; jangan parse atau serialisasi ulang sebelum verifikasi.
  const timestamp = req.get('x-cgs-timestamp') || '';
  const signature = req.get('x-cgs-signature') || '';
  const eventId = req.get('x-cgs-event-id') || '';
  if (!verifySignature(rawBody, timestamp, signature)) return res.sendStatus(401);

  let event;
  try { event = JSON.parse(rawBody.toString('utf8')); } catch { return res.sendStatus(400); }
  if (!event || typeof event !== 'object' || Array.isArray(event) || !eventId || event.id !== eventId) return res.sendStatus(400);

  if (event.event === 'webhook.test') {
    const challenge = event.data?.challenge;
    if (typeof challenge !== 'string' || !challenge) return res.sendStatus(400);
    return res.status(200).json({ event: 'webhook.test', challenge });
  }
  if (event.event !== 'payment.paid' || event.data?.status !== 'PAID') return res.sendStatus(400);

  try {
    await processPaymentEventOnce(eventId, event.data); // deduplikasi dan update pesanan satu kali
    return res.sendStatus(204);
  } catch {
    return res.sendStatus(500);
  }
});

app.use(express.json());
```

### Verifikasi signature pada backend Kotlin

Baca raw body sebagai `ByteArray` sebelum memproses JSON. Secret callback hanya boleh berada pada backend.

```kotlin
import java.security.MessageDigest
import java.time.Instant
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

fun verifyCgsSignature(
    rawBody: ByteArray,
    timestampHeader: String?,
    signatureHeader: String?,
    secret: String,
): Boolean {
    val timestampText = timestampHeader ?: return false
    if (!timestampText.matches(Regex("[0-9]{10}"))) return false
    val timestamp = timestampText.toLongOrNull() ?: return false
    if (kotlin.math.abs(Instant.now().epochSecond - timestamp) > 300) return false

    val signatureHex = signatureHeader
        ?.removePrefix("sha256=")
        ?.takeIf { it.matches(Regex("[0-9a-fA-F]{64}")) }
        ?: return false
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256"))
    val expected = mac.doFinal((timestampText + ".").toByteArray(Charsets.UTF_8) + rawBody)
    val received = signatureHex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    return MessageDigest.isEqual(expected, received)
}
```

Setelah signature valid, validasi `event` dan `status`. Untuk `webhook.test`, balas JSON berisi `event: "webhook.test"` dan `challenge` dari payload. Untuk `payment.paid`, deduplikasi event ID sebelum mengubah status pesanan.

## 7. Instalasi website PWA, Android APK, dan TWA

Petunjuk ini untuk **aplikasi klien Anda yang terdaftar di Zevo Pay**, bukan untuk memasang Zevo Pay sebagai aplikasi. PWA tidak memerlukan APK. TWA memakai wrapper Android untuk website/PWA milik Anda.

### Website sebagai PWA

1. Publikasikan aplikasi klien Anda pada domain HTTPS, misalnya `https://app.example.com`.
2. Siapkan manifest PWA sesuai browser target. Tambahkan service worker bila aplikasi memerlukan cache atau dukungan offline.
3. Android: buka website di Chrome → menu `⋮` → **Install app** atau **Add to Home screen**.
4. Desktop: gunakan ikon **Install** pada Chrome/Edge. iPhone/iPad: Safari → **Share** → **Add to Home Screen**.

Pemasangan PWA dilakukan langsung dari website. Tidak perlu membangun atau memasang APK.

### Android APK native

1. Buat aplikasi klien native dengan Android Studio/Kotlin atau Flutter.
2. Aplikasi meminta pembayaran ke backend Anda; backend berkomunikasi dengan API Zevo Pay.
3. Buka `checkout_url` melalui Chrome Custom Tabs atau browser Android.
4. Tanda tangani APK/AAB dengan kredensial rilis aplikasi Anda dan distribusikan lewat Play Store atau kanal tepercaya. Untuk pengujian lokal:

```bash
adb install -r app-debug.apk
```

### Android TWA

Trusted Web Activity (TWA) adalah wrapper Android yang membuka website/PWA milik aplikasi Anda dalam tampilan layar penuh. TWA bukan APK Zevo Pay dan tidak menggantikan website klien.

1. Pastikan website klien menggunakan HTTPS dan memiliki manifest, misalnya `https://app.example.com/manifest.webmanifest`.
2. Buat wrapper dari manifest website klien:

```bash
npm install --global @bubblewrap/cli
bubblewrap init --manifest=https://app.example.com/manifest.webmanifest
bubblewrap build
```

3. Sediakan `https://app.example.com/.well-known/assetlinks.json` pada domain klien. Ganti package name dan fingerprint dengan nilai sertifikat rilis aplikasi Anda:

```json
[
  {
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": {
      "namespace": "android_app",
      "package_name": "com.example.client",
      "sha256_cert_fingerprints": ["<SHA256_FINGERPRINT_SERTIFIKAT_RILIS>"]
    }
  }
]
```

4. Pastikan package name dan fingerprint cocok dengan APK/AAB yang ditandatangani. Uji instalasi, navigasi kembali, dan perpindahan ke halaman checkout Zevo Pay pada perangkat Android.

Halaman checkout berada pada domain yang berbeda dari website klien. Uji perilaku pembukaan checkout di TWA sebelum merilis aplikasi.

## 8. Error umum

| Kode | Tindakan |
|---|---|
| `401 unauthorized` | Pastikan API key aktif, benar, dan hanya digunakan oleh backend aplikasi. |
| `400 unsupported_payment_method` | Ambil ulang daftar metode dan minta pelanggan memilih metode yang tersedia. |
| `400 amount_requires_rounding` | Sesuaikan nominal atau minta persetujuan pelanggan sebelum memakai pembulatan ke atas. |
| `409 idempotency_conflict` | Key yang sama digunakan dengan body berbeda; buat key baru untuk attempt baru. |
| `409 external_reference_conflict` | Reference sudah digunakan; buat reference unik untuk transaksi baru. |

## Checklist rilis

- [ ] API key dan secret callback tidak berada pada kode klien atau paket aplikasi.
- [ ] Backend memvalidasi pesanan, nominal, metode, dan hak pengguna.
- [ ] Retry memakai idempotency key dan body yang sama.
- [ ] Aplikasi klien membuka hanya `checkout_url` dari respons backend.
- [ ] Callback diverifikasi sebelum status pesanan diperbarui.
- [ ] Event callback dideduplikasi dan status juga dapat diperiksa melalui API.
- [ ] URL PWA/TWA menggunakan domain aplikasi klien, bukan domain checkout.
- [ ] Uji PWA, APK, atau TWA pada perangkat target sebelum distribusi.
