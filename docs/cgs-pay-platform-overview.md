# CGS Pay — Orkestrasi Pembayaran Multi-Aplikasi

> Ringkasan ini direkonsiliasi dengan source code repository ini. Ini bukan audit hukum, audit settlement Trakteer/gateway, atau bukti transaksi live.

CGS Pay adalah payment orchestrator berbasis Cloudflare Workers dan D1. Backend aplikasi terdaftar membuat payment melalui API CGS; CGS meminta sesi pembayaran dari integrasi Trakteer, menampilkan checkout pada domain bersama CGS, memverifikasi notifikasi pembayaran, lalu mengirim callback bertanda tangan ke aplikasi terkait.

## Batas implementasi saat ini: multi-aplikasi, belum full white-label

Konfigurasi setiap aplikasi mencakup nama/slug, prefix referensi, API key, URL webhook tujuan, `whSecret` untuk callback CGS → aplikasi, serta URL situs publik **opsional** untuk identitas ikon checkout. Checkout menampilkan nama aplikasi dan, bila ikon yang didukung berhasil ditemukan dari situs itu, ikon kecil yang diproksi melalui CGS. Jika URL tidak diisi, ikon tidak ditemukan, atau pengambilan gagal, checkout memakai inisial nama aplikasi. Tidak perlu unggah gambar.

Checkout tetap memakai brand dan domain bersama CGS (`CGS PAY` pada `pay.cgs.my.id`). Untuk keamanan, CGS hanya mengambil situs HTTPS publik, membatasi redirect ke origin yang sama, membatasi ukuran respons, dan hanya menyajikan format raster yang diizinkan; SVG dan ikon eksternal diabaikan. Ini sebatas identitas ikon, bukan kontrol logo penuh: aplikasi belum dapat mengatur tema, tata letak, atau domain checkout sendiri. Semua aplikasi juga memakai satu konfigurasi Trakteer utama (`account_key = primary`), bukan akun/merchant Trakteer terpisah per aplikasi. Karena itu, implementasi sekarang tetap **multi-app dengan checkout bersama**, bukan white-label penuh. Login tenant, dashboard tenant, branding checkout yang dapat dikustomisasi, akun provider per aplikasi, dan skema credit masih merupakan rancangan; lihat [`feature-flow-reference-white-label.md`](feature-flow-reference-white-label.md).

## Alur pembayaran yang berjalan

1. Donatur memilih nominal dan metode pada aplikasi sumber. **Backend aplikasi** mengirim permintaan ke `POST /api/v1/payments/create` dengan API key aplikasi dan `Idempotency-Key`; record key berlaku 48 jam dan retry dalam jendela itu harus memakai key serta payload yang sama. API key tidak dikirim ke browser.
2. CGS memvalidasi aplikasi, nominal, metode yang tersedia, harga unit kreator Trakteer, dan idempotensi. CGS membuat order/payment lokal berstatus `PENDING` di D1.
3. CGS meminta sesi pembayaran melalui Trakteer menggunakan konfigurasi kreator utama dan metode yang dipilih. Metode dapat menunjuk gateway partner seperti Xendit atau Midtrans. Pelanggan menerima URL checkout CGS; halaman menampilkan QR inline bila tersedia, atau tombol handoff yang diklik pelanggan untuk URL HTTPS pada host exact `checkout.xendit.co`/`app.midtrans.com`. Halaman status Trakteer, short link, dan host lain tidak dikirim ke browser. Jika tidak ada instruksi aman, pembuatan checkout gagal dengan `trakteer_checkout_unavailable`.

> Syarat Trakteer yang dirujuk pengguna juga menyebut Flip dan iPay88. Pengguna telah menguji checkout Trakteer dan mengamati OVO/LinkAja dapat beralih ke alur Flip. Itu bukti rute downstream pada pengalaman pelanggan, tetapi belum membuktikan method ID/feed, protokol request/response pembuatan sesi, host aman, kelanjutan reference CGS, atau webhook settlement terautentikasi. Source CGS saat ini hanya mengimplementasikan Xendit/Midtrans dan tetap menolak method dengan `gateway: "flip"`; jangan menebak endpoint seperti `/pay/flip/{method}` atau memakai Flip Direct API yang melewati satu akun Trakteer bersama. Flip/iPay88 baru boleh diaktifkan setelah jalur sesi dan settlement Trakteer terverifikasi.

4. Donatur menyelesaikan pembayaran dengan scan QR atau pada gateway yang dibuka dari tombol tersebut. **Pemrosesan dan settlement dana berlangsung di luar CGS** sesuai konfigurasi serta ketentuan Trakteer dan gateway yang dipakai.
5. Trakteer mengirim webhook native ke `POST /api/v1/webhooks/trakteer` dengan `X-Webhook-Token`. CGS memverifikasi token, deduplikasi `transaction_id`, lalu mencocokkan referensi payment, nominal gross, mata uang, masa berlaku, dan status lokal `PENDING`. Untuk webhook native, mata uang dianggap `IDR` jika tidak dikirim; bila `status` ada, nilainya harus menunjukkan sukses. Parser memprioritaskan gross `price` dan, jika tidak ada, menerima alias `amount`, `paid_amount`, atau `support_amount` di root atau `data`; `net_amount` hanya untuk audit, bukan dasar settlement. Hanya event yang lolos pemeriksaan yang dapat mengubah payment/order menjadi `PAID`.
6. CGS mencatat event dan hasilnya di D1, menulis audit, lalu memasukkan callback aplikasi ke outbox. CGS mengirim webhook keluar ke URL aplikasi memakai `whSecret` khusus aplikasi dan `X-CGS-Signature`; retry ditangani oleh outbox/Cron. Aplikasi dapat memakai callback dan API status CGS untuk rekonsiliasi.
7. `return_url` hanya navigasi setelah pembayaran terkonfirmasi; kembali dari checkout tidak membuktikan pembayaran.

Ada jalur opsional untuk settlement adapter tepercaya yang mengirim event ternormalisasi dan `X-Trakteer-Signature`. Jalur ini berbeda dari webhook native Trakteer dan tidak diperlukan untuk integrasi native.

## Dana, ledger, dan hubungan dengan Trakteer

D1 CGS menyimpan data aplikasi, order/payment, event, audit, dan antrean callback—bukan saldo uang atau rekening penampung CGS. Source code tidak menjalankan wallet, penyimpanan dana, atau payout atas nama aplikasi. **Alamat tujuan dana, pihak yang secara kontraktual menerima dana, biaya, dan waktu settlement tidak dapat dipastikan hanya dari kode**; konfirmasikan berdasarkan pengaturan akun serta ketentuan Trakteer/gateway. Karena itu, jangan menyebut Trakteer sebagai “rekening sementara” atau menjanjikan aliran dana tertentu tanpa konfirmasi terpisah.

Menurut pernyataan pemilik produk, CGS Pay bukan bagian, afiliasi, atau mitra resmi Trakteer dan tidak mengklaim endorsement Trakteer. Repository ini memelihara client checkout internal di `src/worker/trakteer-client.ts`, tanpa dependensi runtime ke `@fomnn/trakteer`; client tersebut tetap memakai endpoint Trakteer yang tidak terdokumentasi resmi, sehingga integrasi dapat berubah atau berhenti berfungsi. Source code sendiri tidak dapat mengaudit hubungan hukum/komersial, sehingga klaim itu tetap merupakan pernyataan operator.

## Tujuan arsitektur dan batas klaim

Yang dibuktikan implementasi adalah CGS menyediakan satu jalur ingress Trakteer terpusat dan merutekan hasilnya ke konfigurasi webhook masing-masing aplikasi. Ini mengurangi kebutuhan setiap aplikasi untuk mengimplementasikan verifikasi provider sendiri. Pernyataan eksternal seperti “Trakteer hanya menyediakan satu slot webhook” atau “Trakteer tidak menyediakan API” bukan fakta yang dapat dibuktikan oleh repository ini; verifikasi ulang ke dokumentasi/ketentuan provider sebelum memakainya sebagai klaim produk.

**Ringkasnya:** satu integrasi provider bersama, banyak aplikasi dengan kredensial dan callback masing-masing, checkout tetap berbrand CGS, sementara pemrosesan serta settlement dana dilakukan di luar CGS.

## Source utama yang ditinjau

- `src/worker/payments.ts` — validasi app/idempotensi, pencatatan payment, checkout, dan status.
- `src/worker/trakteer.ts` — metode/gateway, unit harga, pembuatan sesi, validasi QR, dan sanitasi link gateway.
- `src/client/Checkout.tsx` — brand checkout CGS, nama aplikasi, instruksi QR atau tombol handoff gateway, ikon situs opsional, dan fallback inisial.
- `src/worker/application-icon.ts` — discovery/proxy ikon same-origin dengan batas redirect, ukuran, tipe file, dan cache edge.
- `src/worker/webhooks.ts` — autentikasi ingress, pencocokan settlement, transisi `PAID`, dan audit.
- `src/worker/outbox.ts` — callback keluar, HMAC per aplikasi, retry, dan Cron.
- `migrations/0001_initial_schema.sql`–`0005_application_website_url.sql` — skema D1.
