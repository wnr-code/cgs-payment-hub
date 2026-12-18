# CGS Pay

CGS Pay menyediakan API pembayaran untuk aplikasi yang telah terdaftar. Integrasi menggunakan HTTPS dan JSON, sehingga aplikasi dapat dibangun dengan berbagai bahasa, framework, dan perangkat.

## Panduan integrasi

Baca [Panduan Integrasi API](docs/third-party-integration.md) untuk contoh request, pembuatan pembayaran, verifikasi callback, dan pemasangan aplikasi klien.

## Deploy Worker produksi

Prosedur rilis resmi, prasyarat GitHub Actions, batas migrasi D1, dan langkah verifikasi ada di [Panduan deploy produksi](docs/production-deploy.md). Deploy produksi dijalankan manual melalui workflow **Deploy Cloudflare Worker** dari `main`; perubahan branch fitur belum live sampai dirilis melalui alur review tersebut.

## Pilihan aplikasi klien

- **Website / React:** pengguna membuka checkout dari browser.
- **PWA:** website klien dapat dipasang langsung dari browser; tidak memerlukan APK.
- **Android APK:** aplikasi native dapat dibuat dengan Kotlin, Flutter, atau teknologi Android lain.
- **TWA:** wrapper Android untuk website/PWA milik aplikasi klien.

CGS Pay tidak dipasang sebagai library di aplikasi klien. Aplikasi klien memanggil backend Anda; backend menggunakan API CGS Pay dan mengirim URL checkout kembali ke aplikasi. Simpan API key dan secret callback di backend—jangan sertakan di browser, PWA, APK, atau TWA.
