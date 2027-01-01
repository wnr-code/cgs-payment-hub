import { AlertTriangle, ArrowRight, BookOpen, CheckCircle2, ChevronDown, Copy, GraduationCap, KeyRound, Link2, LockKeyhole, ShieldCheck, Webhook } from 'lucide-react';
import { currentCgsOrigin } from './cgs-url';

interface TutorialProps {
  onCopy: (label: string, value: string) => void;
  copied: string;
  onNavigate: (module: 'apps' | 'application' | 'webhooks' | 'connector' | 'docs') => void;
}

const tutorialCgsBaseUrl = currentCgsOrigin();

const environmentExample = String.raw`# Nilai aktif, disimpan di secret manager backend; jangan commit file .env
CGS_APP_API_KEY=cgs_live_GANTI_DENGAN_KREDENSIAL_APP
CGS_WH_SECRET=cgs_whsec_GANTI_DENGAN_SECRET_WEBHOOK

# Hanya sementara selama rotasi, setelah kandidat diterbitkan
CGS_APP_API_KEY_NEXT=cgs_live_KEY_PENGGANTI_UNTUK_UJI
CGS_WH_SECRET_NEXT=cgs_whsec_KANDIDAT_UNTUK_VERIFIKASI
# Opsional: secret lama selama masa singkat setelah konfirmasi rotasi
CGS_WH_SECRET_PREVIOUS=cgs_whsec_SECRET_LAMA_UNTUK_GRACE_PERIOD`;

const confirmApiKeyRotationExample = String.raw`curl --fail-with-body -X POST ${tutorialCgsBaseUrl}/api/v1/credentials/confirm-rotation -H "Authorization: Bearer $CGS_APP_API_KEY_NEXT"`;

const sandboxPaymentExample = String.raw`curl --fail-with-body -X POST ${tutorialCgsBaseUrl}/api/v1/payments/create -H 'Authorization: Bearer $CGS_TEST_APP_API_KEY' -H 'Idempotency-Key: sandbox-try-001' -H 'Content-Type: application/json' -d '{"amount":15000,"currency":"IDR","payment_method":"qris","external_reference":"TEST-ORDER-001","description":"Pesanan uji"}'`;

const sandboxPaymentResponseExample = String.raw`{
  "payment_id": "pay_sandbox_CONTOH",
  "order_id": "ord_sandbox_CONTOH",
  "status": "PENDING",
  "environment": "sandbox",
  "test_mode": true,
  "checkout_url": "${tutorialCgsBaseUrl}/checkout/<TOKEN>"
}`;

const paymentMethodsExample = String.raw`curl --fail-with-body ${tutorialCgsBaseUrl}/api/v1/payment-methods`;

const paymentMethodsResponseExample = String.raw`{
  "data": [
    { "id": "<ID_METODE>", "status": "available" }
  ]
}`;

const createPaymentExample = String.raw`curl --fail-with-body -X POST ${tutorialCgsBaseUrl}/api/v1/payments/create \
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

const createdPaymentResponseExample = String.raw`{
  "payment_id": "pay_CONTOH",
  "order_id": "ord_CONTOH",
  "reference_code": "QRA-AB12CD34EF",
  "status": "PENDING",
  "checkout_url": "${tutorialCgsBaseUrl}/checkout/<CHECKOUT_TOKEN>"
}`;

const webhookReceiverExample = String.raw`import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';

const app = express();
const isStaging = process.env.APP_ENVIRONMENT === 'staging';
// Staging memuat secret uji saja; production hanya memuat secret live/rotasi.
const webhookSecrets = (isStaging
  ? [process.env.CGS_TEST_WH_SECRET]
  : [process.env.CGS_WH_SECRET, process.env.CGS_WH_SECRET_NEXT, process.env.CGS_WH_SECRET_PREVIOUS])
  .filter((secret) => typeof secret === 'string' && secret.length > 0); // teks UTF-8 penuh

function verifyCgsSignature(rawBody, timestamp, signatureHeader) {
  if (webhookSecrets.length === 0 || !/^\d{10}$/.test(timestamp || '')) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) return false;

  const match = /^sha256=([a-f0-9]{64})$/i.exec(signatureHeader || '');
  if (!match) return false;

  const received = Buffer.from(match[1], 'hex');
  let accepted = false;
  for (const secret of webhookSecrets) {
    const expected = createHmac('sha256', Buffer.from(secret, 'utf8'))
      .update(timestamp, 'utf8')
      .update('.', 'utf8')
      .update(rawBody)
      .digest();
    accepted = timingSafeEqual(received, expected) || accepted;
  }
  return accepted;
}

app.post('/webhooks/cgs', express.raw({ type: 'application/json', limit: '64kb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body)) return res.sendStatus(400);

  const rawBody = req.body; // verifikasi byte asli sebelum JSON.parse
  const timestamp = req.get('x-cgs-timestamp') || '';
  const signature = req.get('x-cgs-signature') || '';
  const eventId = req.get('x-cgs-event-id') || '';
  const deliveryId = req.get('x-cgs-delivery-id') || '';
  if (!eventId || !deliveryId || !verifyCgsSignature(rawBody, timestamp, signature)) {
    return res.sendStatus(401);
  }

  let event;
  try { event = JSON.parse(rawBody.toString('utf8')); } catch { return res.sendStatus(400); }
  if (!event || typeof event !== 'object' || Array.isArray(event) || event.id !== eventId) {
    return res.sendStatus(400);
  }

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
      await processSandboxPaymentEventOnce({ eventId, deliveryId, data });
      return res.sendStatus(204);
    } catch {
      return res.sendStatus(500);
    }
  }

  if (event.event !== 'payment.paid' || event.data?.status !== 'PAID') {
    return res.sendStatus(204); // hanya untuk event bertanda tangan yang memang diabaikan
  }

  const data = event.data;
  if (typeof data.payment_id !== 'string' ||
      typeof data.order_id !== 'string' ||
      typeof data.reference_code !== 'string' ||
      !Number.isSafeInteger(data.amount) || data.amount <= 0 || data.currency !== 'IDR') {
    return res.sendStatus(400);
  }

  try {
    // Implementasikan secara atomik di database aplikasi Anda:
    // deduplikasi eventId, cocokkan payment/order, reference, amount, currency,
    // lalu tandai lunas satu kali. Jangan percaya return_url/browser.
    await processPaymentEventOnce({ eventId, deliveryId, data });
    return res.sendStatus(204); // 2xx = delivery diakui Zevo Pay
  } catch {
    return res.sendStatus(500); // kegagalan sementara: Zevo Pay dapat mencoba lagi
  }
});

app.use(express.json()); // route raw webhook harus didaftarkan lebih dahulu`;

const paymentEventExample = String.raw`{
  "id": "<ID_EVENT_DARI_X-CGS-EVENT-ID>",
  "event": "payment.paid",
  "data": {
    "payment_id": "pay_example",
    "order_id": "ord_example",
    "external_reference": "INV-2026-0042",
    "amount": 15000,
    "currency": "IDR",
    "status": "PAID"
  }
}`;

function TutorialCodeCard({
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
      <button className="doc-copy-button" type="button" onClick={() => void onCopy(label, code)} aria-label={isCopied ? `${label} tersalin` : `Salin ${label}`} title={isCopied ? 'Tersalin' : `Salin ${label}`}>
        <span aria-live="polite">{isCopied ? 'Tersalin' : 'Salin contoh'}</span>
        {isCopied ? <CheckCircle2 size={16} /> : <Copy size={16} />}
      </button>
    </div>
    <pre><code>{code}</code></pre>
  </article>;
}

export function Tutorial({ onCopy, copied, onNavigate }: TutorialProps) {
  return <div className="docs-layout docs-layout--reference tutorial-layout">
    <section className="panel docs-main tutorial-main">
      <div className="panel-heading panel-heading--wrap">
        <div><span className="eyebrow">PANDUAN PENDAFTARAN APLIKASI</span><h3>Panduan pendaftaran aplikasi dan webhook</h3></div>
        <GraduationCap size={20} className="tutorial-heading-icon" />
      </div>
      <p className="panel-intro">Daftarkan aplikasi sekali, lalu uji dulu di mode Sandbox sebelum mengaktifkan integrasi untuk transaksi nyata. Kedua host transaksi didukung: <code>https://pay.cgs.my.id</code> dan <code>https://pay.zevo.biz.id</code>; contoh kode memilih host yang sedang Anda buka. Kredensial live yang sudah ada tetap live dan tidak berubah saat mode uji diaktifkan.</p>

      <div className="docs-callout tutorial-callout"><ShieldCheck size={16} /><span><strong>Penting:</strong> API key, <code>whSecret</code>, dan token ingress <code>X-Webhook-Token</code> adalah rahasia. Jangan kirim nilainya lewat chat, taruh di browser/Git/APK, atau tempel di URL. Kredensial <code>cgs_test_…</code> hanya untuk backend pengembangan/staging dan tidak dapat memproses uang sungguhan.</span></div>

      <div className="tutorial-actions">
        <button className="button button--primary" type="button" onClick={() => onNavigate('apps')}><KeyRound size={15} /> Buka daftar aplikasi</button>
        <button className="button button--secondary" type="button" onClick={() => onNavigate('webhooks')}><Webhook size={15} /> Buka webhook keluar</button>
        <button className="button button--ghost" type="button" onClick={() => onNavigate('connector')}><Link2 size={15} /> Koneksi Trakteer</button>
        <button className="button button--ghost" type="button" onClick={() => onNavigate('docs')}><BookOpen size={15} /> Dokumentasi API</button>
      </div>

      <ol className="docs-quick-steps tutorial-roadmap">
        <li>Daftarkan aplikasi; aplikasi yang sudah ada tetap live secara default.</li>
        <li>Aktifkan Sandbox dan simpan key/secret <code>cgs_test_…</code> hanya di backend pengembangan.</li>
        <li>Hubungkan callback ke server staging, bukan endpoint production.</li>
        <li>Buat checkout uji dan pilih hasil simulasi berhasil/gagal/kedaluwarsa.</li>
        <li>Setelah integrasi siap, gunakan key live di konfigurasi production.</li>
      </ol>

      <details className="docs-section" open>
        <summary><span><strong>1. Siapkan endpoint sebelum mendaftarkan aplikasi</strong><small>URL yang salah atau pengalihan adalah penyebab paling umum tes webhook gagal.</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <ul className="docs-feature-list">
            <li><CheckCircle2 size={16} /><span>Deploy endpoint backend yang dapat dijangkau publik melalui <strong>HTTPS</strong>, misalnya <code>https://api.example.com/webhooks/cgs</code>.</span></li>
            <li><CheckCircle2 size={16} /><span>Endpoint harus menerima <code>POST application/json</code> di path yang sama persis dengan URL yang nanti dimasukkan pada Zevo Pay.</span></li>
            <li><CheckCircle2 size={16} /><span>Gunakan URL final tanpa pengalihan. Zevo Pay tidak mengikuti redirect. URL harus memakai hostname publik—bukan localhost, IP privat, atau alamat staging yang tidak dapat diakses Zevo Pay.</span></li>
            <li><CheckCircle2 size={16} /><span>Pasang handler raw-body sebelum JSON middleware, siapkan penyimpanan deduplikasi event, dan izinkan request dari Worker Zevo Pay mencapai endpoint.</span></li>
          </ul>
          <div className="docs-callout docs-callout--warning"><AlertTriangle size={16} /><span>Jangan pasang API key atau secret di query URL. URL webhook bukan tempat menyimpan kredensial; autentikasi callback memakai header signature HMAC.</span></div>
        </div>
      </details>

      <details className="docs-section" open>
        <summary><span><strong>2. Daftarkan aplikasi baru</strong><small>Dashboard → Daftar aplikasi → Tambah aplikasi.</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <ol className="tutorial-numbered-list">
            <li>Buka <strong>Daftar aplikasi</strong>, pilih <strong>Tambah aplikasi</strong>, lalu lengkapi formulir. Jangan membuat duplikat jika aplikasi Anda sudah terdaftar; buka aplikasi yang ada dan perbarui konfigurasi yang diperlukan.</li>
            <li>Pilih <strong>prefix 2–5 huruf/angka yang unik</strong>, misalnya <code>QRA</code> untuk Quran App. Prefix dipakai pada referensi transaksi—pilih yang stabil dan jangan meniru prefix aplikasi lain.</li>
            <li><strong>Slug</strong> boleh dikosongkan agar dibuat dari nama. Slug dan prefix harus unik; jika muncul konflik, periksa daftar aplikasi dan pilih nilai yang memang milik aplikasi Anda.</li>
            <li><strong>Situs publik</strong> opsional dan hanya untuk pencarian ikon checkout. Ini bukan URL webhook.</li>
            <li><strong>Webhook URL</strong> wajib: masukkan endpoint HTTPS final dari langkah pertama, termasuk path yang tepat.</li>
          </ol>
          <div className="tutorial-field-grid" role="list" aria-label="Kolom pendaftaran aplikasi">
            <div role="listitem"><strong>Nama aplikasi</strong><span>Wajib · maksimal 120 karakter</span></div>
            <div role="listitem"><strong>Prefix korelasi</strong><span>Wajib · 2–5 huruf/angka · unik</span></div>
            <div role="listitem"><strong>Slug</strong><span>Opsional · otomatis dari nama · unik</span></div>
            <div role="listitem"><strong>Situs publik</strong><span>Opsional · HTTPS · hanya untuk ikon</span></div>
            <div role="listitem"><strong>Webhook URL</strong><span>Wajib · HTTPS publik · tanpa redirect</span></div>
            <div role="listitem"><strong>Deskripsi</strong><span>Opsional · maksimal 255 karakter</span></div>
          </div>
          <div className="tutorial-example-row"><span>Contoh data form (ilustrasi)</span><code>Nama: Quran App<br />Prefix: QRA<br />Slug: quran-app<br />Situs: https://shop.example.com<br />Webhook: https://api.example.com/webhooks/cgs</code></div>
        </div>
      </details>

      <details className="docs-section" open>
        <summary><span><strong>Opsional — uji integrasi dengan Sandbox, tanpa transaksi nyata</strong><small>Disarankan sebelum menghubungkan pelanggan atau server production.</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <div className="docs-callout docs-callout--warning"><ShieldCheck size={16} /><span>Sandbox bukan tombol untuk mengubah aplikasi live menjadi mode uji. Aplikasi live dan kredensial yang sudah ada tetap sama; Sandbox membuat kredensial serta data uji yang terpisah untuk aplikasi tersebut.</span></div>
          <ol className="tutorial-numbered-list">
            <li>Buka detail aplikasi pada dashboard, lalu tekan <strong>Aktifkan mode uji</strong>. Simpan API key <code>cgs_test_…</code> dan secret webhook <code>cgs_test_whsec_…</code> yang tampil satu kali sebagai <code>CGS_TEST_APP_API_KEY</code> dan <code>CGS_TEST_WH_SECRET</code>.</li>
            <li>Pasang kedua nilai hanya di environment pengembangan/staging. Jangan menimpa <code>CGS_APP_API_KEY</code> atau <code>CGS_WH_SECRET</code> live; jangan kirim test key dari browser atau APK.</li>
            <li>Opsional, masukkan URL callback HTTPS server staging pada kolom <strong>URL callback sandbox</strong>, simpan, lalu tes callback. Tanpa URL ini, checkout dan pemeriksaan status API tetap dapat diuji, tetapi webhook tidak dikirim. Jangan arahkan callback uji ke pemroses pesanan production.</li>
            <li>Dari backend staging, kirim request pembayaran menggunakan <code>CGS_TEST_APP_API_KEY</code>. Base URL dan format API tetap sama. Sandbox langsung membuat intent uji—tidak memanggil Trakteer, Xendit, Midtrans, atau penyedia lain.</li>
            <li>Buka <code>checkout_url</code>. Halaman akan bertanda <strong>MODE UJI · TANPA UANG NYATA</strong>; pilih hasil simulasi berhasil, gagal, atau kedaluwarsa untuk menguji perubahan status. Callback hanya dikirim untuk hasil berhasil (PAID); FAILED/EXPIRED hanya mengubah status.</li>
            <li>Callback sandbox ditandatangani dengan <code>CGS_TEST_WH_SECRET</code> dan payload memuat <code>environment: "sandbox"</code> serta <code>test_mode: true</code>. Proses di staging saja—jangan tandai invoice production lunas dari event uji.</li>
          </ol>
          <TutorialCodeCard label="Buat checkout sandbox dari backend" language="CURL · SERVER PENGEMBANGAN" code={sandboxPaymentExample} onCopy={onCopy} copied={copied} />
          <TutorialCodeCard label="Respons payment sandbox" language="JSON · CONTOH" code={sandboxPaymentResponseExample} onCopy={onCopy} copied={copied} />
          <p className="docs-small-note">Order, payment, callback, dan settlement uji tersimpan sebagai environment sandbox. Angka dashboard, daftar pembayaran, webhook, dan laporan live tidak memasukkan data sandbox. Menerbitkan ulang kredensial uji mencabut key uji sebelumnya saja; kredensial live tidak berubah.</p>
        </div>
      </details>

      <details className="docs-section">
        <summary><span><strong>3. Simpan kredensial dan rotasi dengan aman</strong><small>Kredensial pengganti tersedia dari detail setiap aplikasi, termasuk yang sudah punya transaksi.</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <div className="tutorial-credential-grid">
            <div><span className="eyebrow">CGS_APP_API_KEY</span><strong>Backend aplikasi → API Zevo Pay</strong><p>Untuk membuat atau memeriksa payment. Simpan pada konfigurasi backend dan kirim sebagai <code>Authorization: Bearer …</code>; bukan dari browser/APK.</p></div>
            <div><span className="eyebrow">CGS_WH_SECRET</span><strong>Zevo Pay → backend aplikasi</strong><p>Secret HMAC per aplikasi untuk memverifikasi <code>X-CGS-Signature</code> callback keluar. Gunakan teks penuh UTF-8; jangan decode bagian base64url.</p></div>
            <div><span className="eyebrow">X-Webhook-Token</span><strong>Trakteer → ingress Zevo Pay</strong><p>Token ingress provider pada <code>POST /api/v1/webhooks/trakteer</code>. Bukan API key aplikasi dan bukan <code>whSecret</code>.</p></div>
          </div>
          <TutorialCodeCard label="Contoh environment backend" language="ENV · PLACEHOLDER" code={environmentExample} onCopy={onCopy} copied={copied} />
          <ul className="docs-feature-list">
            <li><LockKeyhole size={16} /><span>Simpan setiap nilai baru di secret manager backend (misalnya Worker Secret, environment server, atau vault perusahaan); jangan di browser, repository, URL, log, tiket, atau chat.</span></li>
            <li><ShieldCheck size={16} /><span>Dashboard hanya menampilkan key/secret baru satu kali. Key API lama hanya tersimpan sebagai hash dan tidak dapat dipulihkan. Fingerprint 8 karakter adalah penanda non-rahasia, bukan secret untuk signature.</span></li>
            <li><AlertTriangle size={16} /><span><code>TRAKTEER_WEBHOOK_TOKEN</code> pada Worker mengamankan ingress provider dengan header <code>X-Webhook-Token</code>; jangan gunakan untuk autentikasi API aplikasi atau relay keluar.</span></li>
          </ul>
          <h4>Rotasi API key aplikasi lama</h4>
          <ol className="tutorial-numbered-list">
            <li>Pada detail aplikasi yang sudah ada, tekan <strong>Terbitkan API key pengganti</strong>. Riwayat order, relay, payment PAID maupun <code>PENDING</code> tetap tersimpan; API key lama tetap aktif.</li>
            <li>Simpan key baru sebagai <code>CGS_APP_API_KEY_NEXT</code> di backend. Jika aplikasi berstatus <code>ACTIVE</code>, arahkan server ke key itu dengan header <code>Authorization: Bearer $CGS_APP_API_KEY_NEXT</code> dan uji request baca-saja seperti <code>GET /api/v1/payments?limit=1</code>. Untuk aplikasi <code>SUSPENDED</code>, normal API tetap ditolak sampai aplikasi diaktifkan; endpoint konfirmasi rotasi tetap dapat dipanggil memakai key baru.</li>
            <li>Hanya setelah request tersebut berhasil memakai key baru, panggil endpoint konfirmasi dari backend pelanggan. Konfirmasi menonaktifkan semua key lama aplikasi, tetapi key pengganti tetap aktif. Panggil lagi aman jika respons konfirmasi sempat hilang.</li>
          </ol>
          <TutorialCodeCard label="Konfirmasi API key baru dari backend" language="CURL · SERVER PELANGGAN" code={confirmApiKeyRotationExample} onCopy={onCopy} copied={copied} />
          <p className="docs-small-note">Setelah konfirmasi berhasil, jadikan nilai baru sebagai <code>CGS_APP_API_KEY</code> permanen dan hapus <code>CGS_APP_API_KEY_NEXT</code>. Jika uji mendapat HTTP 401 atau backend gagal membaca secret, jangan panggil konfirmasi: periksa environment/deployment, key aplikasi yang dipilih, dan header Bearer. Key lama masih aktif. Jika key pengganti hilang sebelum dipasang, terbitkan pengganti lagi; kandidat hilang saja yang dicabut.</p>
          <h4>Rotasi whSecret tanpa menghentikan relay</h4>
          <ol className="tutorial-numbered-list">
            <li>Pada detail aplikasi yang sama, tekan <strong>Terbitkan whSecret baru</strong>, lalu simpan satu kali tampil sebagai <code>CGS_WH_SECRET_NEXT</code>. Secret aktif lama tidak berubah saat kandidat dibuat.</li>
            <li>Deploy receiver agar signature cocok dengan <strong>secret lama atau baru</strong>. Pertahankan raw body; Zevo Pay menandatangani <code>timestamp + "." + rawBody</code> dalam <code>X-CGS-Signature: sha256=&lt;64 hex&gt;</code>.</li>
            <li>Tekan <strong>Tes kandidat whSecret</strong>. Zevo Pay mengirim challenge bertanda tangan memakai kandidat baru; receiver harus menerima HTTP 2xx dan echo JSON <code>event</code>/<code>challenge</code> yang sama. Ini tes webhook tanpa transaksi.</li>
            <li>Hanya setelah kandidat terverifikasi dan receiver menerima kedua secret, tekan <strong>Konfirmasi &amp; aktifkan</strong>. Relay berikutnya memakai whSecret baru. Pindahkan nilai baru ke <code>CGS_WH_SECRET</code>, pindahkan secret lama sementara ke <code>CGS_WH_SECRET_PREVIOUS</code> untuk request in-flight, hapus <code>CGS_WH_SECRET_NEXT</code>, lalu hapus PREVIOUS setelah delivery stabil.</li>
          </ol>
          <p className="docs-small-note">Jika tes gagal, jangan konfirmasi: whSecret aktif lama terus menandatangani relay. Periksa <code>CGS_WH_SECRET_NEXT</code>, verifikasi raw body/header/timestamp, HTTPS dan challenge; tes ulang setelah deploy. Jika kandidat hilang atau URL callback diubah, terbitkan kandidat baru atau simpan URL lalu tes ulang. Jangan menghapus aplikasi atau riwayatnya untuk memulihkan kredensial.</p>
          <p className="docs-small-note">Contoh environment di atas hanya placeholder. Jangan tempelkan secret production ke contoh, laporan bug, atau percakapan.</p>
        </div>
      </details>

      <details className="docs-section">
        <summary><span><strong>4. Implementasikan receiver HMAC dengan raw body</strong><small>Verifikasi signature dulu, parse JSON setelahnya, lalu proses payment satu kali.</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <p>Zevo Pay mengirim header <code>X-CGS-Event-Id</code>, <code>X-CGS-Delivery-Id</code>, <code>X-CGS-Timestamp</code>, dan <code>X-CGS-Signature: sha256=&lt;64 hex&gt;</code>. Signature adalah HMAC-SHA256 dari <code>timestamp + "." + rawBody</code>; key-nya adalah seluruh <code>whSecret</code> persis seperti diterbitkan Zevo Pay.</p>
          <TutorialCodeCard label="Receiver webhook Node.js Express" language="NODE.JS · EXPRESS" code={webhookReceiverExample} onCopy={onCopy} copied={copied} />
          <div className="docs-callout"><ShieldCheck size={16} /><span>Contoh receiver memanggil <code>processPaymentEventOnce</code> sebagai placeholder. Implementasikan fungsi tersebut secara atomik di database aplikasi: cocokkan <code>payment_id</code>, <code>order_id</code>, reference, nominal, dan currency; deduplikasi berdasarkan <code>event.id</code>; baru ubah order ke lunas. Pastikan perubahan sudah tersimpan sebelum membalas 2xx; balas 5xx untuk kegagalan sementara agar relay dapat mencoba lagi.</span></div>
          <h4>Contoh payload payment</h4>
          <TutorialCodeCard label="Contoh event payment.paid" language="JSON · CONTOH" code={paymentEventExample} onCopy={onCopy} copied={copied} />
          <p className="docs-small-note">Deduplikasi dengan Event ID, bukan Delivery ID: delivery yang sama dapat dicoba ulang. Jangan tandai lunas hanya karena pengguna kembali ke <code>return_url</code>.</p>
        </div>
      </details>

      <details className="docs-section">
        <summary><span><strong>5. Buat payment dari backend aplikasi</strong><small>Ambil metode terbaru, gunakan key idempotensi unik, simpan ID sebelum membuka checkout.</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <p>Ambil daftar metode dan pakai <code>id</code> yang berstatus <code>available</code>. Jangan hardcode ID metode lama atau memanggil API dengan API key dari browser. API hanya menerima currency <code>IDR</code>, <code>amount</code> bilangan bulat 1–10.000.000, dan nominal harus mengikuti <code>min_price</code>/<code>max_price</code> metode.</p>
          <div className="docs-callout docs-callout--warning"><AlertTriangle size={16} /><span>Sebelum membuat pembayaran, buka <strong>Operasional lanjutan → Koneksi Trakteer</strong>. Isi Creator user ID (ID saja, bukan URL/slug), pastikan checkout siap, lalu atur webhook native Trakteer ke <code>POST {tutorialCgsBaseUrl}/api/v1/webhooks/trakteer</code> dengan header <code>X-Webhook-Token</code> yang cocok. Worker secret <code>TRAKTEER_WEBHOOK_TOKEN</code> diprioritaskan; bila tidak ada, token fallback disimpan terenkripsi pada koneksi Trakteer. HMAC adapter bersifat opsional. Ini jalur webhook masuk Trakteer, berbeda dari webhook keluar yang memakai <code>whSecret</code> per aplikasi.</span></div>
          <TutorialCodeCard label="Ambil daftar metode" language="CURL · TANPA API KEY" code={paymentMethodsExample} onCopy={onCopy} copied={copied} />
          <TutorialCodeCard label="Contoh respons daftar metode" language="JSON · POTONGAN" code={paymentMethodsResponseExample} onCopy={onCopy} copied={copied} />
          <TutorialCodeCard label="Buat payment backend" language="CURL · BACKEND SAJA" code={createPaymentExample} onCopy={onCopy} copied={copied} />
          <TutorialCodeCard label="Contoh respons buat payment" language="JSON · RINGKASAN" code={createdPaymentResponseExample} onCopy={onCopy} copied={copied} />
          <p>Berikan <code>checkout_url</code> dari respons ke pelanggan untuk menyelesaikan pembayaran; jangan membuat URL checkout sendiri. Respons awal berstatus <code>PENDING</code>, bukan bukti lunas.</p>
          <ul className="docs-feature-list">
            <li><CheckCircle2 size={16} /><span><code>Idempotency-Key</code> wajib 8–128 karakter ASCII tanpa spasi. Gunakan key baru untuk payment attempt baru; saat retry dengan body yang sama dalam jendela 48 jam, pakai key yang sama. Jangan pakai key lama untuk nominal atau metode yang sudah berubah.</span></li>
            <li><CheckCircle2 size={16} /><span>Jika mengirim <code>external_reference</code>, buat nilainya unik per aplikasi (maksimal 128 karakter). Retry attempt yang sama memakai key dan body yang sama; payment attempt baru perlu key baru dan reference baru (misalnya <code>INV-2026-0042-A2</code>) agar tidak mendapat <code>409 external_reference_conflict</code>. Simpan <code>payment_id</code>, <code>order_id</code>, dan reference di backend sebelum mengembalikan <code>checkout_url</code> ke klien.</span></li>
            <li><AlertTriangle size={16} /><span>HTTP sukses membuat checkout bukan status lunas. Payment hanya dianggap <code>PAID</code> setelah event terautentikasi cocok dengan record aplikasi.</span></li>
          </ul>
        </div>
      </details>

      <details className="docs-section">
        <summary><span><strong>6. Jalankan Tes webhook, lalu uji end-to-end</strong><small>Challenge tidak membuat payment; delivery sungguhan harus berasal dari aplikasi yang benar.</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <ol className="tutorial-numbered-list">
            <li>Buka detail aplikasi dan pastikan URL yang tersimpan sama persis dengan route backend. Tekan <strong>Tes webhook</strong>.</li>
            <li>Zevo Pay mengirim event bertanda tangan <code>webhook.test</code>. Receiver harus membalas HTTP 2xx dengan JSON yang berisi <code>{'{ "event": "webhook.test", "challenge": "nilai-sama-persis" }'}</code>.</li>
            <li>Balas cepat: tes berhenti setelah 8 detik dan respons dibatasi maksimal 2 KB. JSON harus memuat challenge yang sama persis dengan <code>event.data.challenge</code>.</li>
            <li>Status <strong>VERIFIED</strong> hanya membuktikan signed challenge pada jalur <strong>Zevo Pay → aplikasi Anda</strong> berhasil. Tes ini tidak membuat payment, tidak menguji jalur ingress <strong>Trakteer → Zevo Pay</strong> atau settlement Trakteer, dan tidak menjamin event <code>payment.paid</code> akan diproses database aplikasi.</li>
            <li>Untuk end-to-end, buat pembayaran menggunakan API key aplikasi merchant yang sama, selesaikan pembayaran melalui metode resmi, lalu periksa <strong>Webhook keluar</strong> hingga pengiriman berstatus <code>DELIVERED</code>.</li>
            <li>Di halaman Webhook keluar, gunakan tombol salin pada URL atau ID; tombol diagnostik menyalin status, percobaan ulang, HTTP, latensi, dan error. Body respons endpoint tidak disimpan oleh sistem.</li>
          </ol>
          <div className="docs-callout docs-callout--warning"><AlertTriangle size={16} /><span>Payment pada halaman Support Developers menggunakan aplikasi sistem yang tidak mengirim webhook relay keluar. Jangan gunakan transaksi Support sebagai uji callback aplikasi merchant.</span></div>
        </div>
      </details>

      <details className="docs-section">
        <summary><span><strong>7. Diagnosis cepat jika ada masalah</strong><small>Bedakan kegagalan Tes webhook, signature, dan delivery payment.</small></span><ChevronDown size={17} /></summary>
        <div className="docs-section-body">
          <div className="tutorial-troubleshoot-grid">
            <div><strong>Tes mendapat 404</strong><span>Path atau method tidak cocok, atau deployment receiver belum aktif. Pastikan route menerima POST.</span></div>
            <div><strong>Tes mendapat 3xx / redirect</strong><span>Masukkan URL HTTPS final langsung; Zevo Pay tidak mengikuti pengalihan.</span></div>
            <div><strong><code>invalid_signature</code> / HTTP 401</strong><span>Pastikan memakai <code>whSecret</code> Zevo Pay yang tepat, raw body asli, timestamp 10 digit, dan header signature. Jangan gunakan token ingress Trakteer.</span></div>
            <div><strong>HTTP 2xx tapi Tes FAILED</strong><span>Balas JSON berisi event <code>webhook.test</code> dan challenge yang sama persis. Body kosong atau challenge berbeda tidak lolos verifikasi.</span></div>
            <div><strong>Pengiriman masih PENDING</strong><span>Lihat HTTP terakhir, error, percobaan, dan jadwal percobaan ulang di Webhook keluar. Non-2xx atau masalah jaringan akan memicu percobaan ulang.</span></div>
            <div><strong>Pembayaran PAID, belum ada webhook keluar</strong><span>Pastikan pembayaran dibuat untuk aplikasi merchant dengan URL webhook aktif. Status transaksi PAID bukan bukti bahwa webhook berhasil dikirim.</span></div>
          </div>
          <p className="docs-small-note">Jika fingerprint di detail aplikasi dan catatan fingerprint secret manager tidak cocok, backend kemungkinan memakai secret yang berbeda. Jika fingerprint cocok tetapi signature tetap ditolak, cek raw body, header, timestamp, serta versi receiver; fingerprint bukan tes seluruh handler. Jangan pernah membagikan secret mentah.</p>
          <button className="button button--secondary tutorial-inline-action" type="button" onClick={() => onNavigate('webhooks')}><Webhook size={15} /> Buka pemantauan webhook</button>
        </div>
      </details>
    </section>

    <aside className="panel panel--dark docs-aside tutorial-aside">
      <span className="eyebrow">CHECKLIST SEBELUM AKTIF</span>
      <h3>Sebelum menerima pelanggan</h3>
      <ul className="docs-check-list">
        <li>App memakai nama jelas serta prefix 2–5 karakter yang unik.</li>
        <li>Webhook URL adalah endpoint HTTPS final, publik, dan tidak redirect.</li>
        <li>API key dan <code>whSecret</code> tersimpan aman di backend, bukan browser.</li>
        <li>Koneksi Trakteer aktif dengan Creator user ID yang benar.</li>
        <li>Tes webhook menghasilkan <code>VERIFIED</code> dengan challenge yang benar.</li>
        <li>Backend memverifikasi raw body, timestamp, signature, dan Event ID.</li>
        <li>Event <code>payment.paid</code> dideduplikasi dan dicocokkan ke order/nominal.</li>
        <li>Uji sungguhan pada app merchant menghasilkan <code>DELIVERED</code>.</li>
      </ul>
      <div className="tutorial-key-separation">
        <strong>Jangan tertukar</strong>
        <span><code>CGS_APP_API_KEY</code> → backend Anda membuat payment di Zevo Pay.</span>
        <span><code>whSecret</code> → backend Anda memverifikasi callback Zevo Pay.</span>
        <span><code>X-Webhook-Token</code> → Zevo Pay memverifikasi ingress Trakteer.</span>
      </div>
      <div className="docs-callout docs-callout--warning"><AlertTriangle size={16} /><span>Webhook keluar menyimpan status dan metadata, bukan body respons HTTP endpoint.</span></div>
      <button className="button button--primary button--full" type="button" onClick={() => onNavigate('apps')}><ArrowRight size={15} /> Mulai pendaftaran</button>
    </aside>
  </div>;
}
