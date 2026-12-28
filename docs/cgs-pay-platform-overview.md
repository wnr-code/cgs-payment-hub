# Zevo Pay — Orkestrasi Pembayaran Multi-Aplikasi

> Ringkasan ini direkonsiliasi dengan source code repository ini. Ini bukan audit hukum, audit settlement Trakteer/gateway, atau bukti transaksi live. Rebrand menjadi Zevo Pay tidak mengubah rute API, header `X-CGS-*`, nama kredensial `CGS_*`, maupun prefix referensi transaksi.

Zevo Pay adalah payment orchestrator berbasis Cloudflare Workers dan D1. Backend aplikasi terdaftar membuat payment melalui API Zevo Pay; Zevo Pay meminta sesi pembayaran dari integrasi Trakteer, menampilkan checkout pada domain bersama Zevo Pay, memverifikasi notifikasi pembayaran, lalu mengirim callback bertanda tangan ke aplikasi terkait.

## Batas implementasi saat ini: multi-aplikasi, belum full white-label

Konfigurasi setiap aplikasi mencakup nama/slug, prefix referensi, API key, URL webhook tujuan, `whSecret` untuk callback Zevo Pay → aplikasi, serta URL situs publik **opsional** untuk identitas ikon checkout. Checkout menampilkan nama aplikasi dan, bila ikon yang didukung berhasil ditemukan dari situs itu, ikon kecil yang diproksi melalui Zevo Pay. Jika URL tidak diisi, ikon tidak ditemukan, atau pengambilan gagal, checkout memakai inisial nama aplikasi. Tidak perlu unggah gambar.

Checkout tetap memakai brand bersama Zevo Pay dan dapat diakses melalui dua host yang menuju Worker serta D1 yang sama: `pay.cgs.my.id` (kanonis) dan `pay.zevo.biz.id` (alias transaksi). URL checkout mengikuti host yang dipakai saat membuat request. Untuk keamanan, Zevo Pay hanya mengambil situs HTTPS publik, membatasi redirect ke origin yang sama, membatasi ukuran respons, dan hanya menyajikan format raster yang diizinkan; SVG dan ikon eksternal diabaikan. Ini sebatas identitas ikon, bukan kontrol logo penuh: aplikasi belum dapat mengatur tema, tata letak, atau domain checkout sendiri. Semua aplikasi juga memakai satu konfigurasi Trakteer utama (`account_key = primary`), bukan akun/merchant Trakteer terpisah per aplikasi. Karena itu, implementasi sekarang tetap **multi-app dengan checkout bersama**, bukan white-label penuh. Login tenant, dashboard tenant, branding checkout yang dapat dikustomisasi, akun provider per aplikasi, dan skema credit masih merupakan rancangan; lihat [`feature-flow-reference-white-label.md`](feature-flow-reference-white-label.md).

## Alur pembayaran yang berjalan

1. Donatur memilih nominal dan metode pada aplikasi sumber. **Backend aplikasi** mengirim permintaan ke `POST /api/v1/payments/create` dengan API key aplikasi dan `Idempotency-Key`; record key berlaku 48 jam dan retry dalam jendela itu harus memakai key serta payload yang sama. API key tidak dikirim ke browser.
2. Zevo Pay memvalidasi aplikasi, nominal, metode yang tersedia, harga unit kreator Trakteer, dan idempotensi. Zevo Pay membuat order/payment lokal berstatus `PENDING` di D1.
3. Zevo Pay meminta sesi pembayaran melalui Trakteer menggunakan konfigurasi kreator utama dan metode yang dipilih. Metode pada aplikasi terautentikasi dapat menunjuk gateway partner seperti Xendit atau Midtrans; checkout Zevo Pay menampilkan QR inline atau tombol HTTPS pada host exact sesuai jenis instruksi. Untuk Support Developers, hanya QRIS Trakteer dengan payload QR inline yang ditampilkan dan diterima; tujuan hosted, Snap, dan redirect tidak diteruskan ke browser. Jika instruksi aman tidak tersedia, pembuatan checkout gagal dengan `trakteer_checkout_unavailable` (atau `support_checkout_unavailable` untuk halaman dukungan).

> Syarat Trakteer yang dirujuk pengguna juga menyebut Flip dan iPay88. Pengguna telah menguji checkout Trakteer dan mengamati OVO/LinkAja dapat beralih ke alur Flip. Itu bukti rute downstream pada pengalaman pelanggan, tetapi belum membuktikan method ID/feed, protokol request/response pembuatan sesi, host aman, kelanjutan reference berprefix CGS, atau webhook settlement terautentikasi. Source code Zevo Pay saat ini hanya mengimplementasikan Xendit/Midtrans dan tetap menolak method dengan `gateway: "flip"`; jangan menebak endpoint seperti `/pay/flip/{method}` atau memakai Flip Direct API yang melewati satu akun Trakteer bersama. Flip/iPay88 baru boleh diaktifkan setelah jalur sesi dan settlement Trakteer terverifikasi.

4. Donatur menyelesaikan pembayaran dengan scan QR atau pada gateway yang dibuka dari tombol tersebut. **Pemrosesan dan settlement dana berlangsung di luar Zevo Pay** sesuai konfigurasi serta ketentuan Trakteer dan gateway yang dipakai.
5. Trakteer mengirim webhook native ke `POST /api/v1/webhooks/trakteer` dengan `X-Webhook-Token`. Zevo Pay memverifikasi token, deduplikasi `transaction_id`, lalu mencocokkan referensi payment, nominal gross, mata uang, masa berlaku, dan status lokal `PENDING`. Untuk webhook native, mata uang dianggap `IDR` jika tidak dikirim; bila `status` ada, nilainya harus menunjukkan sukses. Parser memprioritaskan gross `price` dan, jika tidak ada, menerima alias `amount`, `paid_amount`, atau `support_amount` di root atau `data`; `net_amount` hanya untuk audit, bukan dasar settlement. Hanya event yang lolos pemeriksaan yang dapat mengubah payment/order menjadi `PAID`.
6. Zevo Pay mencatat event dan hasilnya di D1, menulis audit, lalu memasukkan callback aplikasi ke outbox. Zevo Pay mengirim webhook keluar ke URL aplikasi memakai `whSecret` khusus aplikasi dan `X-CGS-Signature`; retry ditangani oleh outbox/Cron. Aplikasi dapat memakai callback dan API status Zevo Pay untuk rekonsiliasi.
7. `return_url` hanya navigasi setelah pembayaran terkonfirmasi; kembali dari checkout tidak membuktikan pembayaran.

Ada jalur opsional untuk settlement adapter tepercaya yang mengirim event ternormalisasi dan `X-Trakteer-Signature`. Jalur ini berbeda dari webhook native Trakteer dan tidak diperlukan untuk integrasi native.

## Pemantauan relay webhook di admin

Webhook Monitor mencatat callback **keluar** dari Zevo Pay ke URL aplikasi, bukan webhook masuk dari Trakteer. Baris delivery menyediakan salin URL target serta ID delivery, event, dan payment. Bundel diagnostik salin mencakup aplikasi, status, jumlah/jadwal retry, HTTP terakhir, latensi, error, dan waktu update. ID event diambil dari `payload_json.id`.

Detail aplikasi juga menampilkan fingerprint 8 karakter untuk membandingkan `whSecret` Zevo Pay dengan `webhook_secret.fingerprint` di QuranKu `/api/cgs/diag`. Fingerprint dibuat dari secret yang didekripsi di Worker; endpoint daftar aplikasi mengembalikan fingerprint, bukan secret mentah atau ciphertext. Endpoint registrasi tetap menampilkan kredensial baru satu kali. Rumus yang diselaraskan dengan source QuranKu adalah HMAC-SHA256 atas `whSecret` yang dinormalisasi (trim spasi dan tanda kutip di tepi), dengan pesan `quranku-cgs-webhook`, lalu 8 karakter heksadesimal pertama. Kecocokan hanya berlaku bila build production QuranKu menggunakan rumus diagnostik yang sama.

Relay membuang body respons HTTP setelah membaca status. Karena body itu tidak disimpan di D1, Monitor hanya dapat menunjukkan status HTTP, latensi, dan error yang dicatat—bukan body respons endpoint. Status payment `PAID` juga tidak berarti delivery sudah sukses; periksa status delivery secara terpisah. Payment dari Support Developers memang tidak membuat relay webhook keluar.

## Halaman Support Developers

Route publik `/developers` (alias `/support` dan `/support-developers`) membuat payment lewat endpoint server-side Zevo Pay untuk aplikasi sistem `Support Developers`; tidak ada API key di browser. Profil kreator dibatasi ke ID `@lanteraku` yang tercatat di source. Untuk sementara, form hanya menampilkan dan menerima QRIS Trakteer bila sesi mengembalikan payload QR inline yang tervalidasi. QRIS ditampilkan oleh Custom Native UI Zevo Pay; tidak ada iframe, Snap.js, Snap redirect, maupun handoff ke tab baru. Bank, virtual account, dan e-wallet disembunyikan serta ditolak sampai kontrak API resmi Trakteer menyediakan instruksi native yang dibutuhkan, termasuk bank/nomor VA, total bayar final, dan masa berlaku. Nominal dukungan tidak diperlakukan sebagai total gateway final. Rentang unit mengikuti batas nominal QRIS yang dilaporkan upstream; bila batas maksimum upstream tidak tersedia, batas transaksi sistem Zevo Pay sebesar Rp10.000.000 berlaku. Endpoint memeriksa same-origin, idempotensi, dan batas lima pembuatan per alamat IP Cloudflare per jendela 15 menit. Hanya webhook terautentikasi yang dapat mengubah status menjadi `PAID`; aplikasi sistem ini tidak mengirim relay webhook keluar.

Zevo Pay tidak mengikis halaman gateway atau menampilkan nomor rekening/VA yang tidak diberikan oleh sumber terverifikasi. Migrasi D1 `0006_public_support_checkout.sql` harus diterapkan sebelum endpoint pembayaran publik diaktifkan.

## Dana, ledger, dan hubungan dengan Trakteer

D1 layanan menyimpan data aplikasi, order/payment, event, audit, dan antrean callback—bukan saldo uang atau rekening penampung milik layanan. Source code tidak menjalankan wallet, penyimpanan dana, atau payout atas nama aplikasi. **Alamat tujuan dana, pihak yang secara kontraktual menerima dana, biaya, dan waktu settlement tidak dapat dipastikan hanya dari kode**; konfirmasikan berdasarkan pengaturan akun serta ketentuan Trakteer/gateway. Karena itu, jangan menyebut Trakteer sebagai “rekening sementara” atau menjanjikan aliran dana tertentu tanpa konfirmasi terpisah.

Menurut pernyataan pemilik produk, Zevo Pay bukan bagian, afiliasi, atau mitra resmi Trakteer dan tidak mengklaim endorsement Trakteer. Repository ini memelihara client checkout internal di `src/worker/trakteer-client.ts`, tanpa dependensi runtime ke `@fomnn/trakteer`; client tersebut tetap memakai endpoint Trakteer yang tidak terdokumentasi resmi, sehingga integrasi dapat berubah atau berhenti berfungsi. Source code sendiri tidak dapat mengaudit hubungan hukum/komersial, sehingga klaim itu tetap merupakan pernyataan operator.

## Tujuan arsitektur dan batas klaim

Yang dibuktikan implementasi adalah Zevo Pay menyediakan satu jalur ingress Trakteer terpusat dan merutekan hasilnya ke konfigurasi webhook masing-masing aplikasi. Ini mengurangi kebutuhan setiap aplikasi untuk mengimplementasikan verifikasi provider sendiri. Pernyataan eksternal seperti “Trakteer hanya menyediakan satu slot webhook” atau “Trakteer tidak menyediakan API” bukan fakta yang dapat dibuktikan oleh repository ini; verifikasi ulang ke dokumentasi/ketentuan provider sebelum memakainya sebagai klaim produk.

**Ringkasnya:** satu integrasi provider bersama, banyak aplikasi dengan kredensial dan callback masing-masing, checkout tetap berbrand Zevo Pay, sementara pemrosesan serta settlement dana dilakukan di luar Zevo Pay.

## Source utama yang ditinjau

- `src/worker/payments.ts` — validasi app/idempotensi, pencatatan payment, checkout, dan status.
- `src/worker/trakteer.ts` — metode/gateway, unit harga, pembuatan sesi, validasi QR, dan sanitasi link gateway.
- `src/client/Checkout.tsx` — brand checkout Zevo Pay, nama aplikasi, instruksi QR atau tombol handoff gateway, ikon situs opsional, dan fallback inisial.
- `src/worker/application-icon.ts` — discovery/proxy ikon same-origin dengan batas redirect, ukuran, tipe file, dan cache edge.
- `src/worker/webhooks.ts` — autentikasi ingress, pencocokan settlement, transisi `PAID`, dan audit.
- `src/worker/outbox.ts` — callback keluar, HMAC per aplikasi, retry, dan Cron.
- `src/worker/support.ts` — konfigurasi dukungan publik yang dipatok ke `@lanteraku` dan endpoint same-origin.
- `src/worker/reports.ts` — validasi laporan publik dan proxy server-side ke WNR Central Report Relay.
- `migrations/0001_initial_schema.sql`–`0007_public_report_rate_limits.sql` — skema D1, aplikasi dukungan publik, dan rate limit laporan.
