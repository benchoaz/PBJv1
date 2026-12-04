# Catatan Rencana & Diskusi: Bot Telegram AI PBJ (`PBJv1`)

**Status:** Tahap diskusi / pematangan alur (belum dibuat PRD / workflow / implementasi).  
**Tanggal Catatan:** 2026-12-03

---

## 1. Visi & Ruang Lingkup
Bot Telegram berbasis AI yang luwes dan **mampu menggantikan seluruh alur kerja aplikasi web `PBJv1`** dari HP (tanpa perlu laptop).  
**Ruang Lingkup Awal:** **E-Purchasing (Katalog Elektronik) tanpa HPS** (sah sesuai Perpres 16/2018 jo. 12/2021 & Kepka LKPP 122/2022).

---

## 2. Pemetaan Alur Pengadaan Lengkap (End-to-End di Telegram)

### Tahap 0 — Autentikasi Berlapis (Whitelist + Email OTP + PIN)
- **Step 1 — Binding & Email OTP (Verifikasi Perangkat):**
  - Saat user pertama kali menghubungi bot, user memasukkan NIP/Email yang terdaftar di tabel `users`.
  - Backend mengirim **OTP 6 digit** ke email user (via SMTP, berlaku 5 menit, maksimal 3–5 percobaan) untuk mengikat `telegram_id` secara sah ke akun Satker (`idSatker`, `department`, `perangkatDaerah`, nama PPK/PP aktif).
- **Step 2 — PIN Keamanan (6 Digit, Disimpan Ter-hash):**
  - Sebelum bot menjalankan perintah / membuka data anggaran, user wajib memasukkan **PIN** (disimpan menggunakan hash `bcrypt`/`argon2`, tidak pernah plaintext).
  - **Auto-Lock Sesi:** Sesi otomatis terkunci setelah idle (misal 15–30 menit) sehingga jika HP tertinggal/dipinjam orang lain, bot tetap meminta PIN ulang.
  - **Proteksi Brute-Force & Audit Log:** Salah PIN/OTP berulang (misal 5x) otomatis mengunci sementara, dan seluruh aktivitas bot dicatat di audit log.

### Tahap 1 — Cek Kebutuhan, RUP (SIRUP) & Anggaran Kas (RAK)
- User chat natural (misal: *"Saya mau belanja laptop 5 unit"* atau *"Mau belanja snack rapat"*).
- Bot memanggil API Backend (`sirup/saved`, `rak/accounts`, `reports/absorption`) untuk menampilkan:
  - **No. SIRUP** & Nama Paket RUP yang cocok (tombol pilih jika ada beberapa).
  - **Jenis / Metode Pengadaan** (`E-Purchasing`).
  - **Pagu DPA**, **Sisa Anggaran Kas (RAK) Triwulan berjalan**, dan **Realisasi terpakai**.
  - Peringatan otomatis jika kas triwulan berjalan tidak mencukupi.

### Tahap 2 — Rincian Item, Lokasi Pengiriman & Waktu Pelaksanaan
- Bot menampilkan rincian barang dari DPA/RAK (user bisa konfirmasi atau ubah qty lewat chat).
- **Tempat Tujuan Pengiriman:** tombol pilihan cepat (`Kantor [Satker]` atau ketik alamat) → sekaligus menjadi titik referensi **DSS Jarak Penyedia**.
- **Waktu Pelaksanaan / Pengiriman:** tombol pilihan cepat (`1 Hari (Hari H Acara)`, `2 Hari Kalender`, `3 Hari Kalender`, `30 Hari Kerja`, `Sesuai Jadwal Rapat`, atau ketik manual).

### Tahap 3 — Survei e-Katalog, Evaluasi Jarak (DSS) & Pilih Penyedia
- Bot menjalankan `survey-service` (`/api/survey/run`) di VPS untuk mencari produk di `katalog.inaproc.id`.
- Bot mengevaluasi jarak lewat `POST /api/dss/evaluate-distance` dan menampilkan 2–3 kandidat penyedia dengan:
  - Nama Penyedia, status `UMKK`, asal Kecamatan/Kode Pos, estimasi jarak (`km`), dan status DSS (`Prioritas Utama • 1 Kecamatan` / `Direkomendasikan` / `Perlu Justifikasi`).
- User memilih penyedia lewat tombol Inline Keyboard Telegram, menentukan harga negosiasi, dan Bot mengambil **screenshot bukti e-Katalog** (`/api/survey/screenshot`) serta mengirim preview gambarnya ke chat jika perlu dicek.

### Tahap 4 — Generate Dokumen PDF (ZIP) & Finalisasi Selesai
- Konfirmasi/auto-isi Nomor & Tanggal Surat (DPP, Nota Dinas, BAHP).
- Server merakit HTML **Nota Dinas**, **DPP (tanpa HPS)**, dan **BAHP** (termasuk lampiran screenshot), merender ke **PDF** via `survey-service /render-pdf` (bukan Word `.docx` agar layout presisi), lalu membungkusnya ke **1 file `.zip`** dan mengirimkannya ke chat Telegram.
- Bot menyimpan paket ke database Web (`/api/projects`) dan menyediakan tombol **`[✓ Tandai Paket Selesai]`** agar otomatis tercatat `Selesai` di **Daftar Paket** & **Laporan Realisasi Anggaran**.

---

## 3. Komponen Teknis yang Perlu Dibangun Nanti
1. **Server-Side HTML Document Generator:** Memindahkan/menyatukan template HTML **Nota Dinas**, **DPP (tanpa HPS)**, dan **BAHP** agar bisa dirender oleh server tanpa browser React.
2. **Keamanan Email OTP, PIN & Binding `telegram_id` di `models.User`:** Menambahkan kolom `email`, `telegram_id`, `bot_pin_hash`, serta layanan kirim Email OTP (SMTP) + manajemen sesi & auto-lock.
3. **`bot-service` (Node.js `grammy`/`telegraf` atau Go) + AI Tool Calling:** Mengelola sesi percakapan per user, Inline Keyboard Telegram, pemanggilan API `PBJv1`, dan pengemasan `.zip` PDF.

---

## 4. Keputusan Data DPA, Anggaran Kas (RAK) & Format Output
- **Format Output Dokumen Bot:** 1 file `.zip` berisi kumpulan PDF siap cetak (Nota Dinas, DPP, BAHP) hasil render Puppeteer `/render-pdf` (bukan `.docx`/Word).
- **Metode Upload DPA & Anggaran Kas (RAK):** **Upload Keseluruhan 1 Tahun Anggaran di Awal** melalui Web oleh Admin/Keuangan/PPK (karena Bagian Keuangan sudah memiliki DPA dan RAK 1 tahun anggaran).
  - *Alasan:* Bot Telegram dapat langsung menjawab ketersediaan No. SIRUP, Pagu, dan Sisa Kas RAK Triwulan I–IV secara instan tanpa user perlu upload file DPA di HP setiap kali mau belanja.
  - *Jika ada Pergeseran / Perubahan APBD (PAK):* Cukup re-upload DPA/RAK versi terbaru di Web untuk memperbarui pagu & jadwal kas tanpa menghapus riwayat realisasi paket yang sudah `Selesai`.
