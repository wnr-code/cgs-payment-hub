import { AlertTriangle, CheckCircle2, ChevronDown, Copy, ShieldCheck } from 'lucide-react';
import { currentCgsOrigin } from './cgs-url';

interface IntegrationGuideProps {
  onCopy: (label: string, value: string) => void;
  copied: string;
}

function DocBlock({
  method,
  path,
  note,
  code,
  onCopy,
  copied,
}: {
  method: string;
  path: string;
  note: string;
  code: string;
  onCopy: (label: string, value: string) => void;
  copied: string;
}) {
  const label = `${method} ${path}`;
  const isCopied = copied === label;
  return <article className="doc-block">
    <div className="doc-route">
      <span className={`method method--${method.toLowerCase()}`}>{method}</span>
      <code>{path}</code>
      <button className="copy-button" onClick={() => void onCopy(label, code)} aria-label={isCopied ? `Contoh ${label} tersalin` : `Salin contoh ${label}`} title={isCopied ? 'Tersalin' : `Salin contoh ${label}`}>
        {isCopied ? <CheckCircle2 size={16} /> : <Copy size={16} />}
      </button>
    </div>
    <p>{note}</p>
    <pre><code>{code}</code></pre>
  </article>;
}

function DocCodeBlock({
  label,
  language,
  code,
  onCopy,
  copied,
}: {
  label: string;
  language: string;
  code: string;
  onCopy: (label: string, value: string) => void;
  copied: string;
}) {
  const isCopied = copied === label;
  return <article className="doc-code-card">
    <div className="doc-code-toolbar">
      <span>{language}</span>
      <button className="doc-copy-button" onClick={() => void onCopy(label, code)} aria-label={isCopied ? `Kode ${label} tersalin` : `Salin ${label}`} title={isCopied ? 'Tersalin' : `Salin ${label}`}>
        <span aria-live="polite">{isCopied ? 'Tersalin' : 'Salin'}</span>
        {isCopied ? <CheckCircle2 size={16} /> : <Copy size={16} />}
      </button>
    </div>
    <pre><code>{code}</code></pre>
  </article>;
}

export function IntegrationGuide({ onCopy, copied }: IntegrationGuideProps) {
  const baseUrl = currentCgsOrigin();
  const methodsExample = String.raw`curl --fail-with-body ${baseUrl}/api/v1/payment-methods`;
  const sandboxPaymentExample = String.raw`curl --fail-with-body -X POST ${baseUrl}/api/v1/payments/create -H 'Authorization: Bearer $CGS_TEST_APP_API_KEY' -H 'Idempotency-Key: sandbox-try-001' -H 'Content-Type: application/json' -d '{"amount":15000,"currency":"IDR","payment_method":"qris","external_reference":"TEST-ORDER-001","description":"Pesanan uji"}'`;
  const createPaymentExample = String.raw`curl --fail-with-body -X POST ${baseUrl}/api/v1/payments/create \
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
  }'`;
  const paymentListExample = String.raw`curl --fail-with-body '${baseUrl}/api/v1/payments?limit=25&status=PAID' \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>'`;
  const paymentStatusExample = String.raw`curl --fail-with-body ${baseUrl}/api/v1/payments/<PAYMENT_ID> \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>'

curl --fail-with-body ${baseUrl}/api/v1/orders/<ORDER_ID>/status \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>'`;
  const paymentCancelExample = String.raw`curl --fail-with-body -X POST ${baseUrl}/api/v1/payments/<PAYMENT_ID>/cancel \
  -H 'Authorization: Bearer <CGS_APP_API_KEY>'`;
  const nodeBackendExample = String.raw`const CGS_BASE_URL = '${baseUrl}';
const CGS_APP_API_KEY = process.env.CGS_APP_API_KEY; // hanya di backend

export async function createCgsCheckout(order) {
  if (!CGS_APP_API_KEY) throw new Error('Konfigurasi pembayaran belum tersedia');

  // attemptId dibuat oleh backend dan tetap sama saat retry attempt yang sama.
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
  if (!response.ok) throw new Error(body?.error?.message || 'Permintaan pembayaran gagal');
  if (!body.checkout_url) throw new Error('URL checkout tidak tersedia');

  // Catat payment_id/order_id pada sistem aplikasi sebelum mengirim URL ke aplikasi klien.
  return {
    paymentId: body.payment_id,
    orderId: body.order_id,
    amount: body.amount,
    checkoutUrl: body.checkout_url,
  };
}`;
  const kotlinBackendExample = String.raw`// Contoh backend Kotlin dengan Ktor Client + kotlinx.serialization.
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
  val response = cgsClient.post("${baseUrl}/api/v1/payments/create") {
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
}`;
  const reactClientExample = String.raw`// Browser React memanggil backend milik aplikasi Anda, bukan API key Zevo Pay.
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
}`;
  const androidClientExample = String.raw`// Android Kotlin: Retrofit diarahkan ke backend aplikasi Anda.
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
}`;
  const flutterClientExample = String.raw`// Flutter memanggil backend aplikasi. Paket: http dan url_launcher.
import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:url_launcher/url_launcher.dart';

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
await launchUrl(checkout, mode: LaunchMode.externalApplication);`;
  const nodeWebhookExample = String.raw`import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';

const app = express();
const isStaging = process.env.APP_ENVIRONMENT === 'staging';
// Staging accepts only the test secret; production never loads it.
const secret = isStaging ? process.env.CGS_TEST_WH_SECRET : process.env.CGS_WH_SECRET;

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
  if (event.data?.environment === 'sandbox' || event.data?.test_mode === true || event.data?.provider === 'sandbox') {
    const data = event.data;
    if (!isStaging) return res.sendStatus(204); // test secret tidak dimuat di production.
    if (event.event !== 'payment.paid' || data.status !== 'PAID' || data.environment !== 'sandbox' ||
        data.test_mode !== true || data.provider !== 'sandbox' ||
        typeof data.payment_id !== 'string' || typeof data.order_id !== 'string' ||
        typeof data.reference_code !== 'string' || !Number.isSafeInteger(data.amount) ||
        data.amount <= 0 || data.currency !== 'IDR') return res.sendStatus(400);
    try {
      await processSandboxPaymentEventOnce(eventId, data); // deduplikasi dan database staging saja.
      return res.sendStatus(204);
    } catch {
      return res.sendStatus(500);
    }
  }
  if (event.event !== 'payment.paid' || event.data?.status !== 'PAID') return res.sendStatus(400);

  try {
    // Deduplicasikan eventId dan perbarui pesanan aplikasi secara atomik.
    await processPaymentEventOnce(eventId, event.data);
    return res.sendStatus(204);
  } catch {
    return res.sendStatus(500); // kegagalan sementara dapat dicoba ulang
  }
});

app.use(express.json()); // setelah route raw webhook`;
  const kotlinWebhookExample = String.raw`import java.security.MessageDigest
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

// Ambil raw request body dan verifikasi sebelum mengubahnya menjadi JSON.
// Jika event=webhook.test, balas JSON dengan event dan challenge yang sama.
// Jika event=payment.paid, validasi status lalu proses eventId satu kali.`;
  const bubblewrapCommands = String.raw`npm install --global @bubblewrap/cli
bubblewrap init --manifest=https://app.example.com/manifest.webmanifest
bubblewrap build`;
  const assetLinksExample = String.raw`[
  {
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": {
      "namespace": "android_app",
      "package_name": "com.example.client",
      "sha256_cert_fingerprints": ["<SHA256_FINGERPRINT_SERTIFIKAT_RILIS>"]
    }
  }
]`;

  return <div className="docs-layout docs-layout--reference">
    <section className="panel docs-main">
      <div className="panel-heading panel-heading--wrap">
        <div><span className="eyebrow">PANDUAN PENGEMBANG</span><h3>Integrasi API Zevo Pay</h3></div>
        <span className="badge badge--blue">REST API v1</span>
      </div>
      <p className="panel-intro">Hubungkan aplikasi yang terdaftar melalui backend aplikasi Anda. Zevo Pay dapat digunakan dari website, PWA, Android APK, TWA, atau aplikasi lintas platform. Base URL transaksi yang didukung: <code>https://pay.cgs.my.id</code> dan <code>https://pay.zevo.biz.id</code>; pilih salah satu. Checkout yang dikembalikan API mengikuti host request. Kunci API hanya dipakai oleh backend—jangan ditanam di browser atau paket aplikasi.</p>

      <details className="docs-section" open>
        <summary><span><strong>Mode uji (Sandbox) — tanpa transaksi uang nyata</strong><small>Gunakan sebelum go-live; aplikasi dan kredensial live yang sudah ada tidak berubah.</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <div className="docs-callout docs-callout--warning"><ShieldCheck size={16} /><span>Di dashboard, buka detail aplikasi lalu pilih <strong>Aktifkan mode uji</strong>. Ini membuat key <code>cgs_test_…</code> dan webhook secret terpisah; bukan toggle yang mengubah key live. Simpan <code>CGS_TEST_APP_API_KEY</code> dan <code>CGS_TEST_WH_SECRET</code> hanya di backend pengembangan/staging.</span></div>
          <ol className="docs-install-guide">
            <li>Opsional, arahkan URL callback sandbox ke endpoint HTTPS staging yang terpisah dari production. Tanpa URL, create checkout dan status API tetap dapat diuji, tetapi callback tidak dikirim.</li>
            <li>Gunakan key uji dengan endpoint dan format request yang sama. Simulator tidak memanggil penyedia atau gateway pembayaran live.</li>
            <li>Buka <code>checkout_url</code> bertanda <strong>MODE UJI</strong>, lalu pilih simulasi berhasil, gagal, atau kedaluwarsa. Tidak ada penagihan uang nyata.</li>
            <li>Callback uji menggunakan secret <code>CGS_TEST_WH_SECRET</code> dan membawa <code>environment: "sandbox"</code>, <code>test_mode: true</code>. Arahkan hanya ke staging: receiver staging memakai database uji terpisah, sedangkan production tidak memuat test secret dan tidak dapat menerima callback uji. Jangan tandai order live lunas.</li>
            <li>Data uji dan hitungannya terpisah dari ledger, ringkasan, dan webhook live. Setelah siap, konfigurasi production tetap memakai <code>CGS_APP_API_KEY</code> dan <code>CGS_WH_SECRET</code>.</li>
          </ol>
          <DocCodeBlock label="Buat checkout sandbox" language="CURL · BACKEND PENGEMBANGAN" code={sandboxPaymentExample} onCopy={onCopy} copied={copied} />
        </div>
      </details>

      <details className="docs-section" open>
        <summary><span><strong>Alur integrasi</strong><small>Backend aplikasi menjadi penghubung yang aman</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <ol className="docs-quick-steps">
            <li>Dapatkan kredensial aplikasi dari pengelola Zevo Pay dan simpan pada konfigurasi server aplikasi.</li>
            <li>Backend mengambil daftar metode yang tersedia, lalu membuat pembayaran dengan metode yang dipilih pelanggan.</li>
            <li>Backend mengirim URL checkout yang dikembalikan API ke website atau aplikasi Android milik Anda.</li>
            <li>Siapkan endpoint HTTPS publik untuk menerima notifikasi pembayaran dan verifikasi tanda tangannya sebelum memperbarui status pesanan.</li>
          </ol>
          <div className="docs-callout"><ShieldCheck size={15} /><span>API key dan secret callback tidak pernah dikirim ke React, Flutter, APK, atau browser. Semua platform klien memanggil backend aplikasi Anda.</span></div>
        </div>
      </details>

      <details className="docs-section">
        <summary><span><strong>Kredensial dan rotasi aman</strong><small>Bedakan arah API key, whSecret, dan token ingress; rotasi tidak menghapus data</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <div className="tutorial-credential-grid">
            <div><span className="eyebrow">CGS_APP_API_KEY</span><strong>Backend Anda → API Zevo Pay</strong><p>Autentikasi merchant melalui <code>Authorization: Bearer …</code>. Simpan hanya di secret manager backend.</p></div>
            <div><span className="eyebrow">CGS_WH_SECRET</span><strong>Zevo Pay → backend Anda</strong><p>Secret HMAC per aplikasi untuk callback <code>X-CGS-Signature</code>; verifikasi dengan raw body dan <code>X-CGS-Timestamp</code>.</p></div>
            <div><span className="eyebrow">X-Webhook-Token</span><strong>Webhook ingress provider → Zevo Pay</strong><p>Token ingress provider pada header <code>X-Webhook-Token</code>. Tidak menggantikan dua kredensial aplikasi di atas.</p></div>
          </div>
          <h4>API key</h4>
          <p>Di detail aplikasi—termasuk aplikasi lama yang punya payment <code>PENDING</code>—terbitkan key pengganti. Pasang sebagai <code>CGS_APP_API_KEY_NEXT</code>. Jika status aplikasi <code>ACTIVE</code>, uji API read-only melalui <code>GET /api/v1/payments?limit=1</code>, kemudian konfirmasi dari backend dengan key baru. Jika aplikasi <code>SUSPENDED</code>, endpoint konfirmasi tetap dapat mengautentikasi key baru; API merchant lain tetap ditolak hingga aplikasi diaktifkan. Konfirmasi baru mencabut key lama setelah bukti autentikasi key pengganti berhasil; transaksi serta riwayat tidak diubah.</p>
          <DocCodeBlock label="Konfirmasi rotasi API key" language="CURL · SERVER PELANGGAN" code={String.raw`curl --fail-with-body -X POST ${baseUrl}/api/v1/credentials/confirm-rotation -H "Authorization: Bearer $CGS_APP_API_KEY_NEXT"`} onCopy={onCopy} copied={copied} />
          <h4>whSecret callback</h4>
          <ol className="docs-install-guide">
            <li>Terbitkan kandidat sekali tampil di detail aplikasi; simpan sebagai <code>CGS_WH_SECRET_NEXT</code>. Nilai aktif lama tetap digunakan selama staging.</li>
            <li>Deploy receiver dengan key ring yang memverifikasi signature menggunakan secret lama maupun baru, atas <code>timestamp + "." + rawBody</code>.</li>
            <li>Jalankan <strong>Tes kandidat whSecret</strong>. Receiver harus echo JSON challenge pada event <code>webhook.test</code> dengan HTTP 2xx. Tes ini tidak membuat transaksi.</li>
            <li>Setelah verified, konfirmasi di dashboard; relay berikutnya memakai secret baru. Pindahkan secret baru ke <code>CGS_WH_SECRET</code>, secret lama sementara ke <code>CGS_WH_SECRET_PREVIOUS</code> untuk request in-flight, lalu hapus NEXT dan PREVIOUS setelah delivery stabil.</li>
          </ol>
          <div className="docs-callout docs-callout--warning"><AlertTriangle size={16} /><span>Jika API key baru belum teruji, jangan konfirmasi; key lama tetap aktif. Jika tes kandidat whSecret gagal, jangan aktifkan rotasi; relay terus memakai secret lama. Perbaiki secret/environment, raw body, nama header, URL HTTPS, atau challenge lalu uji lagi. Jangan mengirim nilai rahasia ke chat/log.</span></div>
        </div>
      </details>

      <details className="docs-section" open>
        <summary><span><strong>Endpoint dan contoh request</strong><small>Gunakan HTTPS dan metode pembayaran terbaru</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <p>Base URL: <code>{baseUrl}</code>. Request yang memakai API key harus dikirim dari backend dengan header <code>Authorization: Bearer &lt;CGS_APP_API_KEY&gt;</code>.</p>
          <DocBlock method="GET" path="/api/v1/payment-methods" note="Ambil daftar terbaru di backend. Gunakan nilai id persis seperti respons API; ketersediaan metode dapat berubah." code={methodsExample} onCopy={onCopy} copied={copied} />
          <p className="docs-small-note">Respons memuat field seperti <code>id</code>, <code>label</code>, <code>status</code>, <code>description</code>, <code>group_label</code>, <code>gateway</code>, <code>min_price</code>, <code>max_price</code>, <code>fee</code>, dan <code>fee_percent</code>. Gunakan metode <code>available</code>; <code>?include_unavailable=true</code> juga menampilkan yang berstatus <code>disabled</code>. Hindari menyimpan daftar metode statis terlalu lama.</p>
          <DocBlock method="POST" path="/api/v1/payments/create" note="Buat pembayaran. Idempotency-Key wajib: 8–128 karakter ASCII tanpa spasi. Gunakan key yang sama hanya untuk retry dengan body yang sama." code={createPaymentExample} onCopy={onCopy} copied={copied} />
          <p className="docs-small-note">Nominal contoh harus cocok dengan kelipatan unit aktif aplikasi. Jika mendapat <code>amount_requires_rounding</code>, minta persetujuan pelanggan sebelum memakai <code>rounding: "up"</code>; body berbeda harus memakai key baru. Jangan membulatkan diam-diam.</p>
          <p className="docs-small-note">Respons sukses berisi <code>payment_id</code>, <code>order_id</code>, <code>amount</code>, <code>requested_amount</code>, <code>status</code>, dan <code>checkout_url</code>. Respons sandbox juga menandai <code>environment: "sandbox"</code> dan <code>test_mode: true</code>; respons live menandai <code>environment: "live"</code>. Buka <code>checkout_url</code> yang dikembalikan API; jangan membentuk URL checkout sendiri. <code>payment_instructions.total_price</code> dan <code>estimated_fee</code> hanya perkiraan; ikuti jumlah akhir pada QR/halaman penyedia.</p>
          <DocCodeBlock label="Contoh respons pembayaran" language="JSON" code={String.raw`{
  "payment_id": "pay_example",
  "order_id": "ord_example",
  "amount": 15000,
  "requested_amount": 15000,
  "currency": "IDR",
  "status": "PENDING",
  "checkout_url": "${baseUrl}/checkout/<TOKEN>"
}`} onCopy={onCopy} copied={copied} />
          <DocBlock method="GET" path="/api/v1/payments" note="Daftar pembayaran aplikasi. limit default 25, maksimum 100; status opsional: PENDING, PAID, EXPIRED, CANCELLED, atau FAILED." code={paymentListExample} onCopy={onCopy} copied={copied} />
          <DocBlock method="GET" path="/api/v1/payments/{payment_id} dan /api/v1/orders/{order_id}/status" note="Baca status dari backend aplikasi. Status dari halaman kembali atau browser bukan konfirmasi pembayaran." code={paymentStatusExample} onCopy={onCopy} copied={copied} />
          <DocBlock method="POST" path="/api/v1/payments/{payment_id}/cancel" note="Batalkan checkout Zevo Pay secara lokal. Endpoint aman di-retry; hanya payment PENDING yang belum melewati expires_at." code={paymentCancelExample} onCopy={onCopy} copied={copied} />
          <p className="docs-small-note"><strong>Kegunaan:</strong> panggil dari backend ketika pelanggan membatalkan sebelum pembayaran dikonfirmasi, stok/slot tidak lagi tersedia, atau aplikasi mengganti attempt yang masih <code>PENDING</code>. Setelah HTTP <code>200</code>, hentikan checkout lokal dan perbarui status order/reservasi mengikuti aturan bisnis aplikasi. API tidak otomatis melepas stok atau membatalkan order bisnis.</p>
          <p className="docs-small-note">Respons mencantumkan <code>status: CANCELLED</code>, <code>already_cancelled</code>, <code>cancellation_scope: local_only</code>, <code>provider_session_revoked: false</code>, dan <code>refund_issued: false</code>. Tidak ada body atau <code>Idempotency-Key</code>; retry saat masih CANCELLED menghasilkan <code>200</code> lagi. Status tidak layak dibatalkan memberi <code>409</code> dengan status terkini; payment aplikasi/environment lain memberi <code>404</code>. Sesi provider tidak dicabut dan refund tidak dilakukan.</p>
          <p className="docs-small-note">Pembayaran provider yang masuk terlambat tetap dapat merekonsiliasi payment <code>CANCELLED</code> menjadi <code>PAID</code> jika callback autentik cocok dengan reference, amount, dan currency, sekalipun <code>expires_at</code> lewat. Zevo Pay lalu mengirim event keluar <code>payment.paid</code>; receiver tetap harus memproses event secara idempoten dan memeriksa status terbaru. Payment otomatis kedaluwarsa setelah 30 menit; Cron memeriksa setiap menit. Status <code>EXPIRED</code> dan <code>FAILED</code> tidak direkonsiliasi oleh aturan ini.</p>
          <ul className="docs-check-list">
            <li>API saat ini hanya mendukung <code>IDR</code>; <code>amount</code> harus berupa bilangan bulat antara Rp1 dan Rp10.000.000. Metode tertentu memiliki batas minimum/maksimum tersendiri; sebagian metode juga mewajibkan field seperti <code>phone</code> atau <code>cashtag</code>.</li>
            <li>Pembuatan pertama merespons HTTP <code>201</code>; retry identik biasanya <code>200</code> atau <code>202</code> bila sesi masih dibuat.</li>
            <li><code>external_reference</code> harus unik untuk aplikasi Anda. Buat nilai baru untuk pembayaran/attempt baru.</li>
            <li>Retry dalam 48 jam memakai <code>Idempotency-Key</code> dan body yang sama. Untuk attempt baru, gunakan key baru.</li>
            <li>Jika menggunakan <code>rounding: "up"</code>, tampilkan nominal yang diminta dan nominal tagihan dari respons kepada pelanggan sebelum pembayaran.</li>
            <li><code>return_url</code> opsional dan harus menggunakan HTTPS pada domain publik. Gunakan webhook atau endpoint status untuk memastikan pembayaran, bukan redirect.</li>
          </ul>
          <div className="docs-callout docs-callout--warning"><span>Contoh error umum: <code>401 unauthorized</code> — periksa kredensial; <code>400 unsupported_payment_method</code> — ambil ulang daftar metode; <code>409 idempotency_conflict</code> — gunakan key baru untuk payload berbeda; <code>409 external_reference_conflict</code> — buat reference unik.</span></div>
        </div>
      </details>

      <details className="docs-section">
        <summary><span><strong>Contoh backend Node.js dan Kotlin</strong><small>Letakkan kredensial di server aplikasi</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <p className="docs-small-note">Contoh berikut membuat pembayaran dari backend dan mengasumsikan metode pilihan tidak memerlukan field tambahan. Nilai pesanan, metode, dan attempt harus ditentukan atau diverifikasi oleh server aplikasi; tangani <code>amount_requires_rounding</code> dengan meminta persetujuan pelanggan.</p>
          <DocCodeBlock label="Node.js backend create payment" language="Node.js · Backend" code={nodeBackendExample} onCopy={onCopy} copied={copied} />
          <DocCodeBlock label="Kotlin Ktor backend create payment" language="Kotlin · Ktor backend" code={kotlinBackendExample} onCopy={onCopy} copied={copied} />
        </div>
      </details>

      <details className="docs-section">
        <summary><span><strong>Contoh klien React, Android Kotlin, dan Flutter</strong><small>Aplikasi klien memanggil backend milik Anda</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <p className="docs-small-note">Endpoint <code>/api/payments/…</code> pada contoh di bawah adalah endpoint milik aplikasi Anda. Backend meneruskan request ke Zevo Pay dan mengembalikan URL checkout. Jangan panggil endpoint pembuatan pembayaran Zevo Pay langsung dari aplikasi klien.</p>
          <DocCodeBlock label="React web" language="React · Browser" code={reactClientExample} onCopy={onCopy} copied={copied} />
          <DocCodeBlock label="Android Kotlin" language="Android · Kotlin · Retrofit" code={androidClientExample} onCopy={onCopy} copied={copied} />
          <DocCodeBlock label="Flutter" language="Flutter · Dart" code={flutterClientExample} onCopy={onCopy} copied={copied} />
        </div>
      </details>

      <details className="docs-section">
        <summary><span><strong>Webhook pembayaran</strong><small>Verifikasi callback sebelum memperbarui pesanan</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <p>Zevo Pay mengirim callback ke endpoint HTTPS publik yang didaftarkan pada aplikasi Anda. Verifikasi tanda tangan terhadap <em>raw body</em> sebelum parsing JSON. <code>whSecret</code> hanya disimpan di backend.</p>
          <DocCodeBlock label="Header webhook Zevo Pay" language="HTTP" code={String.raw`X-CGS-Event-Id: cgs_<EVENT_ID>
X-CGS-Delivery-Id: <DELIVERY_ID>
X-CGS-Timestamp: <UNIX_SECONDS>
X-CGS-Signature: sha256=<64_HEX>`} onCopy={onCopy} copied={copied} />
          <p className="docs-small-note">Tanda tangan: <code>hex(HMAC-SHA256(CGS_WH_SECRET, timestamp + "." + raw_body))</code>. <code>X-CGS-Event-Id</code> stabil untuk event yang sama; gunakan untuk mengabaikan duplikat. Balas 2xx setelah event berhasil diproses atau dikenali sebagai duplikat.</p>
          <DocCodeBlock label="Node.js Express webhook" language="Node.js · Express" code={nodeWebhookExample} onCopy={onCopy} copied={copied} />
          <DocCodeBlock label="Kotlin webhook signature verification" language="Kotlin · Server" code={kotlinWebhookExample} onCopy={onCopy} copied={copied} />
        </div>
      </details>

      <details className="docs-section">
        <summary><span><strong>Instalasi website PWA, Android APK, dan TWA</strong><small>Untuk aplikasi klien yang terdaftar di Zevo Pay</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body docs-install-guide">
          <p>Zevo Pay diintegrasikan melalui API; bukan paket yang ditanam ke aplikasi klien. Anda memasang atau mendistribusikan aplikasi milik Anda—baik website/PWA, Android APK, maupun TWA—lalu aplikasi tersebut membuka URL checkout yang dikembalikan API.</p>
          <h4>Website dan PWA</h4>
          <ol>
            <li>Publikasikan website aplikasi Anda di HTTPS dan siapkan manifest PWA sesuai browser target. Tambahkan service worker bila aplikasi memerlukan cache atau dukungan offline.</li>
            <li>Di Android, buka website Anda di Chrome → menu <code>⋮</code> → <strong>Install app</strong> atau <strong>Add to Home screen</strong>.</li>
            <li>Di desktop Chrome/Edge, pilih ikon <strong>Install</strong> pada address bar. Di iPhone/iPad, buka website di Safari → <strong>Share</strong> → <strong>Add to Home Screen</strong>.</li>
          </ol>
          <p className="docs-callout">PWA dipasang langsung dari website dan tidak memerlukan APK.</p>
          <h4>Android APK native</h4>
          <ol>
            <li>Buat aplikasi Android dengan Kotlin atau Flutter sesuai kebutuhan.</li>
            <li>Aplikasi meminta checkout ke backend Anda. Backend membuat pembayaran ke Zevo Pay dan mengembalikan <code>checkout_url</code>.</li>
            <li>Buka URL HTTPS tersebut melalui Custom Tabs/browser. Rilis APK yang ditandatangani melalui Play Store atau kanal distribusi tepercaya.</li>
          </ol>
          <DocCodeBlock label="Uji pasang APK Android" language="Android Debug Bridge" code="adb install -r app-debug.apk" onCopy={onCopy} copied={copied} />
          <h4>Android TWA</h4>
          <ol>
            <li>TWA memakai wrapper Android untuk website/PWA milik Anda—bukan untuk memasang Zevo Pay.</li>
            <li>Bangun wrapper dari manifest website klien, misalnya <code>https://app.example.com/manifest.webmanifest</code>.</li>
            <li>Sediakan <code>/.well-known/assetlinks.json</code> pada domain website klien. Package name dan fingerprint harus sesuai dengan sertifikat APK/AAB yang dirilis.</li>
            <li>Uji perpindahan ke checkout Zevo Pay karena checkout berada pada domain HTTPS terpisah dari website klien.</li>
          </ol>
          <DocCodeBlock label="Build TWA dari website klien" language="Bubblewrap · Android" code={bubblewrapCommands} onCopy={onCopy} copied={copied} />
          <DocCodeBlock label="Contoh Digital Asset Links untuk aplikasi klien" language="JSON · Ganti dengan nilai rilis Anda" code={assetLinksExample} onCopy={onCopy} copied={copied} />
          <div className="docs-callout docs-callout--warning"><span>Gunakan package name dan fingerprint sertifikat rilis milik aplikasi Anda sendiri. Jangan menyalin nilai contoh ke rilis. Jangan pernah memasukkan API key atau secret callback ke APK/AAB.</span></div>
        </div>
      </details>

      <details className="docs-section">
        <summary><span><strong>Checklist sebelum rilis</strong><small>Langkah pemeriksaan integrasi</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <ul className="docs-check-list">
            <li>API key dan secret callback hanya tersedia pada backend aplikasi.</li>
            <li>Backend memvalidasi pesanan dan nominal sebelum membuat pembayaran.</li>
            <li>Retry pembayaran menggunakan key dan body yang sama; pembayaran baru mendapat key/reference baru.</li>
            <li>Client membuka hanya <code>checkout_url</code> yang dikembalikan backend.</li>
            <li>Webhook diverifikasi pada raw body dan event ID dideduplikasi sebelum status pesanan berubah.</li>
            <li>Status akhir diperiksa dari webhook terverifikasi atau endpoint status, bukan dari halaman kembali.</li>
            <li>Uji PWA, APK, atau TWA pada perangkat target dan pastikan proses kembali dari checkout berjalan baik.</li>
          </ul>
        </div>
      </details>
    </section>

    <aside className="panel panel--dark docs-aside">
      <span className="eyebrow">RINGKASAN ALUR</span>
      <h3>Aplikasi Anda tetap menjadi pusat integrasi</h3>
      <ol className="docs-quick-steps">
        <li>Website, PWA, React, Kotlin, atau Flutter memanggil backend aplikasi.</li>
        <li>Backend memakai API Zevo Pay untuk membuat pembayaran.</li>
        <li>Client membuka URL checkout HTTPS yang diterima dari backend.</li>
        <li>Backend memverifikasi callback dan memperbarui pesanan.</li>
      </ol>
      <div className="security-callout"><ShieldCheck size={16} /><span>Zevo Pay dapat diintegrasikan dengan stack backend apa pun yang mendukung HTTPS dan JSON. Tidak ada API key di aplikasi klien.</span></div>
    </aside>
  </div>;
}
