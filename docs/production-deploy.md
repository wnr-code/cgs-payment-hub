# Deploy Worker produksi CGS Pay

Prosedur ini untuk repository `wnr-code/cgs-payment-hub`, Worker `cgs-payment-hub`, dan D1 `paycgs-hub`. Deploy CGS Pay **tidak** merilis Worker QuranKu di repository terpisah dan **tidak** menjalankan migrasi D1.

## Jalur yang didukung

Gunakan GitHub Actions workflow **Deploy Cloudflare Worker** (`.github/workflows/deploy-cloudflare-worker.yml`) untuk deploy produksi. Workflow ini hanya menjalankan job deploy bila ref yang dipilih adalah `main` dan input konfirmasi `confirm_deploy` bernilai `yes`. Pilihan selain itu tidak melakukan deploy.

Perubahan dari branch kerja harus lebih dulu melewati proses review dan masuk ke `main`. Jangan menjalankan workflow dari branch fitur untuk berharap deploy branch tersebut: workflow memeriksa `main` dan checkout `main` secara eksplisit.

### Langkah deploy

1. Pastikan perubahan yang akan dirilis sudah ada di `main` dan review/tes yang diperlukan selesai. Deploy tidak membuat perubahan pada source branch yang belum digabung.
2. Buka repository GitHub → **Actions** → **Deploy Cloudflare Worker** → **Run workflow**.
3. Pilih branch **`main`** dan ubah konfirmasi menjadi **`yes`** hanya setelah menyetujui deploy produksi.
4. Jalankan workflow, lalu periksa seluruh langkah job **Deploy production Worker** sampai berhasil. Workflow melakukan `npm ci`, typecheck, seluruh tes, build aset, pemeriksaan token Cloudflare, pemeriksaan nama secret inti, lalu menjalankan `npx wrangler deploy` untuk Worker serta Cron Trigger yang dikonfigurasi.
5. Setelah sukses, lakukan smoke test aplikasi yang aman dan pantau Worker/log serta delivery webhook. Gunakan **Tes webhook** pada aplikasi yang URL HTTPS-nya sudah benar untuk memeriksa callback keluar; tes challenge tidak membuat payment atau settlement.

## Prasyarat GitHub Actions

- Repository secret `CLOUDFLARE_API_TOKEN` tersedia dan memiliki izin untuk membaca daftar secret Worker serta deploy Worker pada akun yang dikonfigurasi. Workflow hanya memeriksa keberadaannya sebelum deploy; nilainya tidak dicetak. Workflow migrasi D1 memiliki kebutuhan izin terpisah untuk inspeksi/aplikasi D1.
- Worker `cgs-payment-hub` sudah memiliki secret inti `ADMIN_API_KEY`, `CHECKOUT_TOKEN_SECRET`, dan `CREDENTIALS_ENCRYPTION_KEY`. Workflow memeriksa nama secret, tidak membaca nilainya. Format/nilai secret harus sudah valid untuk aplikasinya.
- `LAPORAN_APIKEY` dan `LAPORAN_APP_ID` bersifat opsional bagi langkah deploy, tetapi tanpa keduanya submit laporan publik tetap fail-closed. `TRAKTEER_WEBHOOK_TOKEN` juga dapat memakai fallback terenkripsi yang diatur pada Trakteer Connector bila Worker secret tidak tersedia.
- `wrangler.toml` menunjuk ke akun, Worker, D1, aset, dan Cron Trigger produksi yang benar. Periksa target sebelum menyetujui rilis.

Jangan menulis token atau nilai secret di Markdown, source, log, atau percakapan. Workflow **Sync Cloudflare Worker Secrets** adalah operasi terpisah untuk mengunggah secret yang dikelola GitHub; workflow itu tidak melakukan deployment, migrasi D1, atau penghapusan Worker.

## Migrasi D1

Deploy Worker tidak menerapkan migrasi D1. Bila rilis membutuhkan migrasi, tinjau SQL dan dampaknya secara terpisah, lalu gunakan workflow **Migrate Cloudflare D1** hanya setelah ada persetujuan eksplisit:

- `confirm_apply: no` menjalankan inspeksi read-only terhadap target dan migrasi yang telah diterapkan.
- `confirm_apply: yes` dapat menerapkan migrasi yang tertunda, hanya dari `main`, ke D1 `paycgs-hub` setelah workflow memverifikasi identitas database.

Jangan memilih `yes` untuk perubahan UI/Worker yang tidak membutuhkan migrasi. Jangan mengarahkan migrasi QuranKu ke D1 CGS atau sebaliknya.

## Validasi lokal dan batasnya

Sebelum merge, jalankan:

```bash
npm ci
npm run typecheck
npm test -- --reporter=dot
npm run build
git diff --check
```

`npm run deploy` tersedia untuk penggunaan Wrangler yang memang terotorisasi dari lingkungan developer, tetapi bukan pengganti jalur rilis GitHub Actions di atas: perintah lokal membutuhkan autentikasi Cloudflare lokal dan tidak menjalankan seluruh preflight deployment workflow. Build lokal yang sukses juga bukan bukti Worker production sudah berubah.

## Status rilis

Catat link workflow run, commit yang dirilis, hasil smoke test, dan apakah migrasi diperlukan. Jangan menyatakan production sudah ter-deploy hanya berdasarkan build lokal, preview Vite, atau perubahan pada branch fitur.
