# Acuan Tambahan — Fitur & Alur Logika CGS Payment Hub

> Acuan tambahan berdasarkan dokumen yang diberikan. Bagian kuota tenant/white-label adalah rancangan untuk dievaluasi, bukan klaim bahwa fitur tersebut sudah diimplementasikan. Integrasi yang tersedia saat ini masih memakai satu konfigurasi Trakteer utama, tetapi arah produk adalah provider-agnostic dan tidak berfokus eksklusif pada Trakteer. Dukungan banyak platform masih merupakan roadmap, belum fitur aktif; detail kondisi sekarang ada di [ringkasan platform](cgs-pay-platform-overview.md). Status pada dokumen sumber bisa sudah kedaluwarsa; gunakan catatan rekonsiliasi di bawah untuk kondisi yang sudah diketahui.
>
> **Keamanan:** dokumen sumber memuat nilai token webhook dalam teks biasa. Nilai itu sengaja tidak disalin ke acuan ini. Jangan menaruh token, API key, atau `whSecret` di dokumentasi atau Git.

## Rekonsiliasi dengan implementasi dan keputusan yang sudah ada

- Ingress native Trakteer yang diautentikasi dengan `X-Webhook-Token` dapat mengubah payment menjadi `PAID` setelah referensi, gross nominal IDR, dan masa berlaku lolos pemeriksaan. Payload resmi boleh tidak menyertakan `status`/`currency`; status yang ada harus menunjukkan sukses, sedangkan mata uang native diasumsikan IDR.
- Cron Trigger `* * * * *` sudah dikonfigurasi dan terdaftar pada Worker production. Pernyataan sumber bahwa Cron belum dikonfigurasi adalah status lama.
- Harga unit Trakteer mengikuti harga unit kreator aktif—bukan asumsi universal Rp1.000 atau kelipatan tetap. Nominal permintaan dan nominal tagihan disimpan terpisah; pembulatan naik harus eksplisit.
- Aturan sesi admin yang berlaku: sesi admin menggunakan cookie `HttpOnly`, `Secure`, `SameSite=Strict`; jangan menyimpan admin key atau sesi autentikasi di `localStorage`. `localStorage` hanya untuk preferensi UI non-sensitif.
- Settlement native kini mengikuti [kontrak webhook Trakteer yang dipublikasikan](https://help.trakteer.id/help-center/articles/70/panduan-webhook): `price` adalah total harga unit, sedangkan `net_amount` adalah hasil setelah potongan. Parser memprioritaskan gross `price`; jika tidak ada, ia menerima alias `amount`, `paid_amount`, atau `support_amount` dari root atau `data`. Nilai terpilih harus cocok persis dengan nominal CGS; `net_amount` dicatat untuk audit dan tidak dapat membuat payment `PAID`. Contoh resmi tidak mencantumkan currency atau status, sehingga webhook native mengasumsikan IDR dan status boleh tidak ada (bila ada harus sukses).
- Endpoint Digital Asset Links sudah tersedia dan mengembalikan daftar kosong yang valid sampai package name Android serta fingerprint sertifikat resmi diberikan.

## Fitur masa depan yang belum termasuk alur saat ini

Hal-hal berikut tidak boleh dijelaskan seolah-olah sudah tersedia di CGS Pay:

### Integrasi multi-platform dukungan/donasi — roadmap

**Arah produk:** BRIDGE CGS Payment Hub direncanakan provider-agnostic dan tidak berfokus eksklusif pada Trakteer. Integrasi multi-platform berikut adalah fitur masa depan; belum ada provider alternatif yang diimplementasikan atau diverifikasi untuk checkout native CGS.

**Presentasi publik:** halaman Support boleh menampilkan kartu `Segera hadir` untuk kandidat di bawah ini sebagai roadmap visual saja. Kartu bukan tombol/metode checkout, tidak membuat transaksi, dan tidak membuktikan kesiapan API, webhook, pembayaran, atau settlement. Alur Support aktif tetap QRIS inline melalui Trakteer `@lanteraku`.

**Kandidat pemeriksaan awal:**

- **Saweria** dan **BagiBagi** — prioritas audit berikutnya berdasarkan kandidat dan referensi yang disampaikan; dokumentasi, API pembuatan transaksi, signature webhook, batas penggunaan, dan izin pemakaian sebagai backend pihak ketiga tetap harus diverifikasi.
- **SociaBuzz, Tako, Sangu, Jajanin, dan Treetmi** — kandidat lanjutan; kemampuan API, webhook terautentikasi, instruksi pembayaran native, dan syarat integrasinya belum dipastikan.
- **Trakteer** — connector yang sudah ada saat ini, bukan satu-satunya target atau batas arah produk.

**Kriteria sebelum provider dipilih:**

1. Memiliki API server-side yang terdokumentasi untuk membuat transaksi dan memberikan identitas transaksi, nominal final, masa berlaku, serta instruksi pembayaran yang bisa ditampilkan secara native. Webhook saja tidak membuktikan bahwa checkout white-label/native dapat dibuat.
2. Menyediakan webhook resmi dengan autentikasi/signature yang dapat diverifikasi; CGS harus memeriksa id transaksi, referensi, nominal gross, mata uang, status, masa berlaku, dan idempotensi. `PAID` hanya boleh ditetapkan oleh event provider yang terautentikasi.
3. Target checkout tetap di `pay.cgs.my.id` menggunakan Custom Native UI—tanpa embed, scraping halaman pembayaran, atau redirect sebagai asumsi. Jika provider tidak memberikan kontrak/instruksi resmi yang cukup, provider belum memenuhi target ini.
4. Dana tetap diselesaikan melalui provider ke akun penerima sesuai aturan provider; CGS tidak menjadi penampung atau mengalihkan dana. Kelayakan penggunaan komersial, kuota webhook, dan persetujuan provider harus diperiksa sebelum aktivasi.

Penilaian dan klaim di atas adalah agenda riset, bukan hasil verifikasi teknis atau hukum dan bukan janji bahwa kandidat tertentu dapat memenuhi seluruh kriteria.

- **White-label penuh per aplikasi:** kontrol tema, identitas/tata letak checkout, serta domain checkout milik aplikasi. Saat ini aplikasi hanya dapat memasang ikon situs secara otomatis dan opsional (tanpa unggah file); checkout tetap memakai brand/domain CGS bersama.
- **Akun/provider terpisah per aplikasi atau tenant:** saat ini semua aplikasi menggunakan satu konfigurasi Trakteer utama (`account_key = primary`). Pemisahan akun kreator, gateway, routing settlement, atau payout belum tersedia.
- **Portal tenant mandiri:** pendaftaran/login tenant, pengelolaan aplikasi sendiri, anggota/operator, dan isolasi kepemilikan tenant. Rancangannya dijelaskan pada bagian berikut.
- **Credit, deposit/top-up, dan ledger biaya tenant:** belum ada saldo atau debit credit di D1; bagian rancangan di bawah bukan mekanisme aktif.
- **Pengelolaan settlement/payout oleh CGS (belum diputuskan sebagai roadmap):** kode saat ini hanya mengelola data/status pembayaran dan callback, bukan saldo uang atau transfer dana. Jika kelak dibutuhkan, ini harus menjadi keputusan produk terpisah dengan desain provider dan peninjauan legal; jangan menganggapnya sudah direncanakan atau bagian dari alur sekarang.

Klaim tentang batas layanan atau kebijakan Trakteer maupun kandidat provider lain (misalnya jumlah slot webhook, akses API, dan izin penggunaan backend pihak ketiga) harus diverifikasi terhadap informasi provider terbaru; klaim itu bukan fitur CGS dan tidak dapat dibuktikan dari source code ini.

## 1. Ingress Webhook Trakteer & transisi status `PAID`

### Kebutuhan

1. Trakteer mengirim `POST /api/v1/webhooks/trakteer` dengan header `X-Webhook-Token` dan payload transaksi, termasuk `transaction_id`, nominal, serta `supporter_message`.
2. Worker memverifikasi token dari secret Worker atau fallback terenkripsi di D1. Token tidak valid harus ditolak; jangan mencatat nilainya.
3. `transaction_id` menjadi kunci idempotensi. Event identik yang diterima ulang tidak boleh memproses transaksi kedua kali.
4. Worker mencocokkan referensi pesanan seperti `[QRN-…]`, `[SEC-…]`, `[BTM-…]`, gross nominal IDR, status lokal `PENDING`, dan masa berlaku. Untuk webhook native, currency yang tidak dikirim dianggap `IDR`; bila provider mengirim status, nilainya harus sukses. Parser memprioritaskan gross `price`; bila tidak ada, alias `amount`, `paid_amount`, atau `support_amount` dapat dipakai, dan nilainya harus sama persis dengan nominal tagihan. `net_amount` hanya untuk audit dan tidak diterima sebagai nominal settlement; tidak ada toleransi overpayment.
5. Setelah validasi, payment/order menjadi `PAID`, audit dicatat, dan relay aplikasi dimasukkan ke outbox.
6. Request yang sudah diautentikasi dan diproses atau ditolak secara deterministik dijawab `200` agar provider tidak mengulang callback yang tidak akan berhasil; kegagalan autentikasi tetap ditolak.

### Catatan kuota

Sumber mengusulkan pengurangan `1 credit` untuk tenant pihak ketiga pada transaksi sukses, sedangkan aplikasi milik sendiri tidak dikenai credit. Titik pemotongan yang tepat perlu diputuskan: saat transisi `PAID` atau saat relay berhasil. Apa pun pilihannya, pemotongan harus atomik dan idempoten agar retry webhook/relay tidak mengurangi saldo berulang.

## 2. Fitur lanjutan: Login/Register & dasbor terpisah

Fitur white-label/tenant harus menyediakan **registrasi dan login** serta area dasbor khusus untuk dua peran. Login tersebut untuk pemilik dan tenant; checkout pelanggan tetap publik tanpa login.

- **Pemilik (`OWNER`, saya):** melihat dan mengelola seluruh tenant, mengaktifkan/menangguhkan akun tenant, memantau saldo dan ledger credit, melihat transaksi serta status webhook/outbox lintas tenant, dan mengelola pengaturan platform.
- **Pihak ketiga/tenant (`TENANT`):** hanya melihat dan mengelola akun, aplikasi, konfigurasi integrasi, transaksi, log webhook/relay, saldo, ledger, dan top-up miliknya sendiri.

### Ketentuan akses dan keamanan

- Halaman registrasi membuat akun tenant; formulir publik tidak boleh memberi pengguna kemampuan memilih atau menaikkan perannya menjadi `OWNER`. Akun pemilik harus dibuat melalui proses bootstrap/admin yang terkontrol.
- Data setiap tenant harus diisolasi server-side; menyembunyikan menu di frontend saja tidak cukup. Semua API memeriksa peran dan kepemilikan tenant pada setiap request.
- Login/register untuk portal lanjutan ini dicatat sebagai alur terpisah dari sesi admin PWA yang sudah ada, sampai pemilik memutuskan apakah keduanya akan disatukan.
- Sesi autentikasi harus menggunakan mekanisme aman (cookie `HttpOnly`, `Secure`, `SameSite` sesuai alur); jangan menyimpan password, token, atau sesi di `localStorage`. Terapkan rate limit untuk login/register.

### Keputusan sebelum implementasi

1. Apakah akun tenant langsung aktif setelah registrasi atau harus disetujui pemilik terlebih dahulu?
2. Apakah registrasi memerlukan verifikasi email, serta bagaimana alur lupa/reset password dan pemulihan akun?
3. Apakah satu akun tenant boleh memiliki beberapa anggota/operator dan beberapa aplikasi, atau satu login hanya memiliki satu aplikasi?
4. Tentukan proses bootstrap, pemulihan, dan penggantian akun `OWNER` tanpa membuka pembuatan peran pemilik lewat registrasi publik.

## 3. Kuota credit white-label

### Rancangan dari sumber

- `1 credit` mewakili biaya layanan Rp500 untuk satu transaksi sukses; nilai ini adalah tarif kuota per transaksi, bukan nominal donasi pelanggan.
- Aplikasi milik sendiri (contoh: Quranku dan Cybersecurity Lab) berstatus `OWNER_FREE` dan menggunakan 0 credit per transaksi.
- Tenant pihak ketiga melakukan top-up dengan acuan Rp500 per credit melalui halaman Trakteer `https://trakteer.id/lanteraku` (creator ID yang dicantumkan dalam sumber: `q07y4nvqzmk03wkx`).
- Pemakaian credit dicatat sebagai ledger di D1 dan saldo didebit secara atomik.
- Jika saldo habis, rancangan menyebut menolak transaksi baru atau menjeda relay sampai top-up. Perilaku ini belum dipilih dan perlu dirinci sebelum implementasi.

### Keputusan yang diperlukan sebelum implementasi

1. Kapan credit didebit—ketika payment menjadi `PAID`, ketika relay berhasil, atau pada titik lain? Bagaimana transaksi yang sudah dibayar ditangani jika saldo habis?
2. Bagaimana top-up dikaitkan ke tenant dan diverifikasi—otomatis melalui event Trakteer atau dikreditkan oleh admin? Halaman deposit saja belum cukup untuk menentukan pemilik saldo.
3. Ketika saldo 0, apakah order baru ditolak saat pembuatan payment, atau pembayaran tetap boleh diterima tetapi relay ditahan? Jangan sampai pelanggan sudah membayar lalu order tidak dapat dipenuhi.
4. Tentukan aturan top-up, koreksi/refund ledger, batas saldo, dan audit trail. Implementasi ledger kemungkinan memerlukan perubahan skema D1; tidak ada migrasi yang dibuat atau dijalankan oleh penyimpanan acuan ini.

## 4. Outgoing relay bertanda tangan HMAC-SHA256 & retry Cron

1. Setelah transaksi `PAID`, Worker menyiapkan payload ternormalisasi dan memasukkannya ke outbox D1.
2. Relay menggunakan `HTTP POST`, `whSecret` per aplikasi, dan header `X-CGS-Signature` berbasis HMAC-SHA256.
3. Redirect tidak diikuti; request memiliki timeout terukur.
4. Respons `2xx` menandai delivery `DELIVERED` dan menyimpan status, latency, serta attempt.
5. Respons non-`2xx`, termasuk `>=300`, atau error jaringan dijadwalkan ulang dengan backoff terbatas.
6. Cron `* * * * *` memproses delivery yang sudah jatuh tempo. Outbox harus tetap idempoten dan tidak mengulang pemotongan credit saat relay dicoba ulang.

## 5. Checkout tanpa login dan tanpa redirect Trakteer

1. Backend aplikasi membuat payment intent melalui `POST /api/v1/payments/create` dengan referensi eksternal, nominal, mata uang, dan `Idempotency-Key` (retensi 48 jam; retry dalam jendela itu memakai key/payload sama; `external_reference` tetap unik per app).
2. Checkout dibuka pada `https://pay.cgs.my.id/checkout/{token}` tanpa login. Halaman menampilkan QR inline atau tombol eksplisit ke gateway HTTPS yang exact di-allowlist (`checkout.xendit.co`/`app.midtrans.com`); URL halaman Trakteer dan short link tidak diberikan ke browser.
3. Status akhir ditentukan backend dari event provider yang terautentikasi, bukan dari aksi browser.
4. Sumber mengusulkan pilihan `EXACT_FORWARD` atau `ROUND_UP_UNIT` untuk nominal ganjil. Ini perlu diselaraskan dengan aturan harga unit kreator aktif: Trakteer mensyaratkan jumlah unit penuh; tidak boleh mengasumsikan langkah universal. Jika nominal dibulatkan naik, gunakan `rounding: "up"` secara eksplisit, simpan `requested_amount` terpisah dari nominal tagihan, dan tampilkan selisih kepada pengguna. Minimum metode pembayaran yang lebih tinggi tetap berlaku.

## 6. Persistensi sesi, mutasi, dan riwayat webhook saat refresh

- Transaksi, event webhook masuk, relay keluar, audit, konfigurasi aplikasi, dan—jika kelak disetujui—ledger credit disimpan di D1.
- Setelah refresh, UI memuat ulang data terbaru melalui API/D1.
- Preferensi tampilan, filter, dan layar aktif boleh disimpan di `localStorage`. Admin key dan sesi autentikasi tidak boleh disimpan di sana; gunakan cookie sesi aman yang divalidasi server.

## 7. TWA Android, Digital Asset Links, dan PWA

1. `/.well-known/assetlinks.json` harus tersedia sebagai JSON dengan status `200`.
2. Manifest dan service worker PWA mendukung instalasi, tetapi cache hanya untuk shell/aset statis; endpoint API dan data finansial harus tetap network-only.
3. Verifikasi TWA baru dapat dilakukan setelah package name dan SHA-256 fingerprint sertifikat Android resmi diberikan. Jangan mengarang nilai tersebut.
