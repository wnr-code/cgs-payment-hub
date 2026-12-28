# Zevo Pay

Zevo Pay menyediakan API pembayaran untuk aplikasi yang telah terdaftar. Integrasi menggunakan HTTPS dan JSON, sehingga aplikasi dapat dibangun dengan berbagai bahasa, framework, dan perangkat.

## Host transaksi

Kedua base URL ini didukung dan menuju layanan serta data yang sama:

- `https://pay.cgs.my.id`
- `https://pay.zevo.biz.id`

`checkout_url` mengikuti host yang dipakai saat membuat request. Rebrand Zevo Pay tidak mengubah rute API, format payload, header webhook `X-CGS-*`, atau nama kredensial integrasi yang sudah ada.

## Panduan integrasi

Baca [Panduan Integrasi API](docs/third-party-integration.md) untuk contoh request, pembuatan pembayaran, verifikasi callback, dan pemasangan aplikasi klien.

## Deploy Worker produksi

Prosedur rilis resmi, prasyarat GitHub Actions, batas migrasi D1, dan langkah verifikasi ada di [Panduan deploy produksi](docs/production-deploy.md). Deploy produksi dijalankan manual melalui workflow **Deploy Cloudflare Worker** dari `main`; perubahan branch fitur belum live sampai dirilis melalui alur review tersebut.

## Pilihan aplikasi klien

- **Website / React:** pengguna membuka checkout dari browser.
- **PWA:** website klien dapat dipasang langsung dari browser; tidak memerlukan APK.
- **Android APK:** aplikasi native dapat dibuat dengan Kotlin, Flutter, atau teknologi Android lain.
- **TWA:** wrapper Android untuk website/PWA milik aplikasi klien.

Zevo Pay tidak dipasang sebagai library di aplikasi klien. Aplikasi klien memanggil backend Anda; backend menggunakan API Zevo Pay dan mengirim URL checkout kembali ke aplikasi. Simpan API key dan secret callback di backend—jangan sertakan di browser, PWA, APK, atau TWA.
