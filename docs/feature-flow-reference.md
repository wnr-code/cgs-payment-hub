# Daftar Fitur & Alur Logika — CGS Payment Hub

> Acuan tambahan untuk rancangan white-label/kuota tenant, Login/Register, dan dasbor Owner/Tenant: [feature-flow-reference-white-label.md](feature-flow-reference-white-label.md). Catatan keamanan dan rekonsiliasi status disertakan di dokumen tersebut.
>
> **Batas saat ini:** implementasi mendukung banyak aplikasi dengan konfigurasi API/callback per aplikasi. Checkout memakai brand/domain CGS bersama dan satu konfigurasi Trakteer utama; URL situs publik opsional dapat digunakan untuk menemukan ikon situs secara otomatis, dengan fallback inisial dan tanpa unggah gambar. Ini belum white-label penuh; lihat [ringkasan platform](cgs-pay-platform-overview.md).

Acuan proyek: Cloudflare Workers + D1 (`bin-pay` → `paycgs-hub`), satu akun Trakteer untuk multi-aplikasi (Quran Digital, Cybersecurity, Buku Tamu, Shortlink/Bio), PWA dan TWA Android.

> Disalin sebagai acuan proyek dari spesifikasi pemilik. Nilai kredensial yang mungkin ada di sumber sengaja tidak disalin. Jangan menyimpan token Trakteer, admin key, atau `whSecret` di dokumentasi; fingerprint Android hanya dipasang pada Digital Asset Links setelah diterima dari pemilik keystore.

## 1. Ingress Trakteer dan transisi `PAID`

1. Trakteer mengirim `POST /api/v1/webhooks/trakteer` dengan `X-Webhook-Token` dan data transaksi native.
2. Worker memeriksa token dari Worker secret `TRAKTEER_WEBHOOK_TOKEN` terlebih dahulu; bila tidak tersedia, gunakan token connector yang dienkripsi di D1. Token tidak valid harus gagal tertutup.
3. `transaction_id` menjadi kunci idempotensi. Pengulangan identik dijawab `200` tanpa transisi kedua; penggunaan ID yang sama dengan body berbeda dicatat sebagai konflik.
4. Korelasi referensi (misalnya `[QRN-…]`, `[SEC-…]`, `[BTM-…]`) dan gross nominal IDR harus cocok. Kontrak webhook resmi Trakteer mendefinisikan `price` sebagai total harga unit dan `net_amount` sebagai nilai setelah potongan; settlement memprioritaskan gross `price`; jika tidak ada, parser menerima alias `amount`, `paid_amount`, atau `support_amount` dari root atau `data`, dan nilai terpilih harus sama persis dengan tagihan CGS. Native event boleh tidak mengirim `currency` (diasumsikan `IDR`) atau `status` (bila ada harus sukses). `net_amount` hanya disimpan untuk audit; tidak ada toleransi overpayment atau selisih. Payment harus masih `PENDING` dan belum kedaluwarsa.
5. Event native yang terautentikasi dapat mengubah payment dan order menjadi `PAID` tanpa menunggu settlement HMAC eksternal. Event, hasil, audit, dan relay disimpan di D1. Event berbeda yang berlomba pada payment yang sama tidak boleh tercatat `ACCEPTED` bila payment telah berubah.
6. Webhook autentik yang sudah diproses atau ditolak secara deterministik dijawab `200` untuk mencegah retry provider yang tidak berguna; autentikasi salah tetap `401`.

## 2. Outgoing relay dan retry otomatis

1. Transisi `PAID` memasukkan payload ke outbox D1 untuk aplikasi yang terdaftar.
2. Setiap aplikasi menggunakan `whSecret` miliknya sendiri. Worker menandatangani `timestamp + "." + rawBody` dengan HMAC-SHA256 dan mengirim `X-CGS-Signature`.
3. Redirect tidak diikuti; request memiliki timeout. Respons `2xx` menandai `DELIVERED`; non-`2xx` atau kegagalan jaringan dijadwalkan ulang dengan backoff terbatas.
4. Retry berjalan melalui Cron `* * * * *` dan juga dapat dipicu oleh request eligible. Outbox mencatat status, HTTP code, latency, attempt, dan waktu retry. Relay bersifat at-least-once sehingga penerima perlu mendeduplikasi event ID.
5. Admin Webhook Monitor menyediakan salin URL target serta diagnostik delivery (ID aplikasi/delivery/event/payment, status, attempt dan jadwal retry, HTTP, latensi, error, waktu update). ID event diambil dari `payload_json.id`. Body respons endpoint dibuang Relay dan tidak disimpan, jadi tidak dapat dibaca atau disalin dari dashboard.

## 3. Checkout CGS dan nominal bebas/ganjil

1. Backend aplikasi memakai API key server-side dan `Idempotency-Key` untuk membuat intent IDR. Record key disimpan 48 jam; retry dalam jendela itu harus memakai key/payload sama, sedangkan `external_reference` non-null tetap unik per app.
2. Checkout publik berada di `https://pay.cgs.my.id/checkout/{token}` atau `https://pay.zevo.biz.id/checkout/{token}` tanpa login. Kedua host menuju layanan/ledger yang sama; URL checkout mengikuti host API yang menerima request. Browser tidak dapat mengubah status pembayaran. Jika URL situs publik aplikasi dikonfigurasi, ikon raster yang lolos pemeriksaan ditampilkan; jika tidak ada atau gagal diambil, halaman memakai inisial aplikasi.
3. Halaman CGS menampilkan QRIS inline bila tersedia. Pada Support Developers, hanya QRIS dengan payload inline resmi yang diterima; semua metode bank, VA, dan e-wallet disembunyikan dan ditolak sampai tersedia kontrak API Trakteer untuk instruksi native dan total final. CGS tidak memuat iframe/Snap.js, membuka Snap, atau mengirim URL provider ke browser untuk alur Support. Gateway handoff lain tetap hanya untuk aplikasi terautentikasi non-Support melalui URL HTTPS di host exact dengan `noopener`, `noreferrer`, dan no-referrer. Jika QRIS inline tidak tersedia, intent gagal dengan `support_checkout_unavailable`; `PAID` tetap hanya berasal dari webhook terautentikasi.
4. Nominal harus positif; nominal gratis Rp0 ditolak tanpa membuat order. Trakteer mensyaratkan whole unit, sehingga minimum dan langkah pembulatan mengikuti harga unit kreator yang aktif—bukan angka Rp5.000 yang di-hardcode dan bukan quantity pecahan. Jika kreator menetapkan Rp1.000/unit, `rounding: "up"` mengubah Rp500 menjadi Rp1.000 dan Rp1.500 menjadi Rp2.000. Jika unit kreator Rp2.500, minimum Rp2.500 dan Rp1.500 dibulatkan ke Rp2.500; jika unit Rp10.000 atau lebih, minimum mengikuti harga tersebut. `requested_amount` dan nominal yang dibebankan (`amount`) dicatat terpisah di D1 dan ditampilkan transparan. Minimum metode pembayaran yang lebih tinggi tetap berlaku.
5. Status checkout diperbarui dari server setelah event terautentikasi; setelah `PAID`, pengguna dapat kembali ke `return_url` yang tervalidasi.

## 4. Persistensi, sesi, dan riwayat setelah refresh

- Ledger transaksi, event ingress (`payment_events`), audit, konfigurasi aplikasi, serta outbox/delivery disimpan di D1.
- Setelah refresh, dashboard mengambil ulang data terbaru dari API/D1; jangan menyimpan respons finansial/API di localStorage atau cache service worker.
- Preferensi non-sensitif seperti tema, modul aktif, pencarian, dan filter boleh disimpan di localStorage.
- Jangan menyimpan admin key di localStorage; kunci hanya dipakai untuk menerbitkan sesi lalu dibuang dari memori UI. Sesi dashboard menggunakan cookie host-only `HttpOnly`, `Secure`, `SameSite=Strict` berumur 8 jam dan divalidasi server. Tombol keluar menghapus cookie browser; karena sesi bertanda tangan bersifat stateless, cookie yang sempat disalin tetap valid sampai kedaluwarsa.
- Riwayat inbound payment event, audit, mutasi, serta outgoing delivery harus bisa dilihat kembali dari modul admin.

## 5. PWA/TWA dan Digital Asset Links

- PWA menyimpan shell dan aset statis saja. Checkout, `/api/*`, health, dan data keuangan selalu network-only.
- `GET /.well-known/assetlinks.json` harus mengembalikan `application/json`. Sebelum Android owner memberikan nilai final, respons berupa daftar statement kosong yang valid.
- Setelah tersedia, konfigurasi `TWA_ANDROID_PACKAGE_NAME` dan `TWA_ANDROID_SHA256_CERT_FINGERPRINTS` dari sumber Android/keystore yang berwenang. Jangan mengarang package name atau fingerprint.
- Manifest dan service worker bersifat same-origin. Untuk menggunakan CGS dari TWA pada kedua host, sediakan dan verifikasi `/.well-known/assetlinks.json` pada masing-masing domain setelah package name serta fingerprint sertifikat resmi dipasang.

## 6. Status operasional

- Branch kerja mengikuti branch Arena aktif. Jangan merge, deploy produksi, atau menjalankan migrasi D1 remote tanpa persetujuan eksplisit.
- Deploy Worker produksi dilakukan manual melalui [Panduan deploy produksi](production-deploy.md) dan workflow **Deploy Cloudflare Worker** dari `main` dengan konfirmasi `yes`; workflow tidak menerima deploy branch fitur dan tidak menerapkan migrasi D1.
- Migration D1 remote `0004_webhook_endpoint_verification.sql` telah diterapkan dan diverifikasi pada production. Perubahan dokumentasi/UI di branch kerja ini tidak menjalankan migrasi remote baru atau memberi izin untuk migrasi berikutnya.
