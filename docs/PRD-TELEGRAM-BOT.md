# PRD: Bot Telegram AI PBJ (`PBJv1`)

**Versi:** 1.0  
**Tanggal:** 2026-12-06  
**Status:** Siap Implementasi (Hasil Finalisasi Riset & Audit Sistem `PBJv1`)  
**Referensi Terkait:** [telegram-bot-notes.md](file:///c:/Users/acer/PBJv1/docs/telegram-bot-notes.md)

---

## 1. Ringkasan Eksekutif & Ruang Lingkup
Bot Telegram AI `PBJv1` adalah asisten pengadaan barang/jasa berbasis percakapan natural (*AI Tool Calling*) dan *Inline Keyboard* yang memungkinkan **PPK**, **Pejabat Pengadaan (PP)**, dan **Admin** menyelesaikan proses pengadaan **E-Purchasing (Katalog Elektronik Inaproc)** langsung dari HP, mulai dari pengecekan RUP/RAK hingga pengiriman dokumen resmi PDF (`.zip`) siap tanda tangan.

### Ruang Lingkup Utama
- **Metode Pengadaan:** E-Purchasing (Katalog Elektronik LKPP / Inaproc), mendukung mode **Tanpa HPS** (sesuai Perpres 16/2018 jo. 12/2021 & Kepka LKPP 122/2022) maupun dengan penetapan HPS.
- **Prasyarat Data:** Master DPA & Master RAK 1 tahun anggaran diunggah terlebih dahulu melalui Web (`Dashboard Master RAK` / `Step 2`) oleh Admin/Keuangan/PPK, sehingga bot dapat langsung membaca RUP, Pagu, dan Sisa Kas RAK secara instan.
- **Output Akhir:** 1 berkas `.zip` berisi PDF **Nota Dinas**, **DPP**, **BAHP**, dan **Lampiran Screenshot e-Katalog** hasil render server-side (`/render-pdf`).

---

## 2. Pengguna & Hak Akses (RBAC)

| Role | Kewenangan di Bot Telegram |
| :--- | :--- |
| **PPK** | Cek paket SIRUP, cek Pagu DPA & sisa kas RAK triwulan, jalankan survei pasar/e-Katalog, konfirmasi rincian item/lokasi/waktu, setujui & kirim paket ke PP, buka kunci draft (jika disetujui). |
| **PP** | Terima notifikasi *push* paket masuk, lihat kandidat penyedia (harga + jarak DSS), pilih penyedia, lakukan e-negosiasi (otomatis AI / input manual + upload foto bukti dari HP), generate & unduh `.zip` BAHP/Surat Pesanan. |
| **Admin** | Cek kesehatan seluruh service (`api`, `dpa-parser`, `survey-service`, `db`, `redis`), buka kunci paksa paket, cek antrean job survei & log error, kelola binding/reset PIN user. |

---

## 3. Arsitektur Sistem & Integrasi

```text
[User HP (Telegram)]
       │
       ▼
[bot-service (Node.js grammy/telegraf + AI Tool Calling)]
       ├──► [Backend API (Go)] ──► /api/projects, /api/sirup/*, /api/dpa/*, /api/rak/*, /api/dss/*
       ├──► [dpa-parser (Python)] ──► Ekstraksi DPA/RAK (jika ada upload susulan/PAK)
       └──► [survey-service (Node + Puppeteer + BullMQ/Redis)]
                 ├──► /api/survey/run (Pencarian Inaproc berjenjang + screenshot)
                 └──► /render-pdf (Render HTML Nota Dinas, DPP, BAHP → PDF)
```

---

## 4. Alur Proses End-to-End di Bot Telegram

### Tahap 0 — Autentikasi Berlapis & Keamanan Sesi
1. **Device Binding & Email OTP:** User memasukkan NIP/Email terdaftar; backend mengirim OTP 6 digit via SMTP (berlaku 5 menit, maks. 5 percobaan) untuk mengikat `telegram_id` ke akun Satker (`idSatker`, `department`, `role`).
2. **PIN Keamanan 6 Digit:** Disimpan dalam bentuk hash (`bcrypt`/`argon2`). Wajib dimasukkan sebelum membuka data anggaran/transaksi.
3. **Auto-Lock & Brute-Force Protection:** Sesi otomatis terkunci setelah idle 15–30 menit; salah PIN/OTP 5x mengunci akun sementara dan tercatat di audit log.

### Tahap 1 — Cek Kebutuhan, SIRUP & Sisa Kas RAK
1. User mengetik kebutuhan secara natural (misal: *"Mau servis komputer 5 unit"* atau `/paket`).
2. Bot memanggil API `sirup/saved`, `dpa/accounts`, dan `rak/accounts` untuk menampilkan:
   - Kode & Nama Paket SIRUP, Kode MAK terstruktur (`Kode Sub Kegiatan` + `Kode Rekening`).
   - Pagu DPA, Realisasi terpakai, dan **Sisa Kas RAK Triwulan berjalan**.
3. **Validasi Otomatis:** Jika `Sisa Belum` RAK belum 0 atau kas triwulan tidak mencukupi, bot memberi peringatan dan menyediakan *deep link* ke Web untuk penyesuaian RAK (atau perintah cepat `bagi 12` jika disetujui).

### Tahap 2 — Konfirmasi Item, Lokasi Pengiriman & Waktu Pelaksanaan
1. Menampilkan rincian barang/jasa dari DPA (user dapat konfirmasi/ubah qty).
2. **Lokasi Pengiriman:** Tombol cepat (`Kantor Satker` atau ketik alamat/kecamatan/koordinat) ➔ menjadi titik referensi evaluasi jarak (DSS).
3. **Waktu Pelaksanaan:** Tombol cepat (`1 Hari / Hari H`, `2 Hari`, `3 Hari`, `30 Hari Kerja`, atau manual).

### Tahap 3 — Survei e-Katalog, Evaluasi Jarak (DSS) & Pemilihan Penyedia
1. Bot memicu `POST /api/survey/run` secara asinkron (membalas *"⏳ Sedang mencari di e-Katalog..."* agar tidak timeout).
2. **Aturan Pencarian & Peringkat (Ongkir = Rp 0):**
   - **Wajib:** Memenuhi spesifikasi & harga ≤ HPS/Pagu (kecuali toggle abaikan harga).
   - **Pencarian Berjenjang:** Lokal target (misal `Kab. Probolinggo`) ➔ Wilayah penyangga/regional (`Kota Probolinggo`, `Pasuruan`, `Lumajang`, `Situbondo`, `Surabaya`) ➔ Nasional (hanya jika regional kosong).
   - **Barang Sensitif Waktu (misal Katering/Makanan):** Terapkan filter radius jarak maksimal terlebih dahulu sebelum mengurutkan harga termurah.
   - **Barang/Jasa Standar:** Urutkan **Termurah** dulu, lalu **Terdekat** sebagai penentu jika harga setara/selisih tipis.
3. Bot memanggil `POST /api/dss/evaluate-distance` dan mengirim maks. 3 kandidat ke chat beserta status jarak (`Sangat Direkomendasikan`, `Direkomendasikan`, `Perlu Justifikasi Ekstra`, `Risiko Logistik Tinggi`) dan screenshot produk.
4. **E-Negosiasi (PP):** Jika harga tayang > HPS, PP memilih **Auto-Nego AI** atau input harga negosiasi manual (+ opsional kirim foto screenshot bukti dari HP).

### Tahap 4 — Generate Dokumen PDF (`.zip`) & Finalisasi
1. Bot mengisi otomatis/mengonfirmasi Nomor & Tanggal Surat (Nota Dinas, DPP, BAHP).
2. Backend merakit HTML resmi (termasuk klausul justifikasi jarak jika dipilih penyedia terdekat, dan lampiran screenshot), lalu merender ke PDF via `survey-service /render-pdf`.
3. Bot mengirim **1 file `.zip`** berisi seluruh PDF ke chat PP & PPK.
4. Tombol **`[✓ Tandai Paket Selesai]`** menyimpan status `Selesai` ke `/api/projects` agar otomatis masuk **Laporan Realisasi Anggaran**.

---

## 5. Daftar Bug, Gap & Hasil Audit Teknis yang Wajib Diperhatikan

Berdasarkan audit kode `PBJv1`, berikut poin-poin kritis yang ditemukan agar bot berjalan stabil di produksi:

| No | Area | Temuan / Bug | Status & Tindak Lanjut untuk Bot |
| :--- | :--- | :--- | :--- |
| **1** | **Pencocokan MAK SIRUP ↔ DPA** | MAK SIRUP berbentuk gabungan `7.01.01.2.09.0006.5.1.02.03.002.00405.`. Sebelumnya `indexOf('5.')` salah potong jika ada angka `5.` di kode kegiatan, dan `substring(0, 6)` (`510201`) menyebabkan *false positive* antara ATK dan Makan Minum. | **Sudah diperbaiki** di `PPKContext.jsx` & `Step2UploadDPA.jsx`. **Wajib** gunakan fungsi pemecah MAK (`Sub Kegiatan` + `Kode Rekening`) yang sama di API backend Go agar bot memakai aturan yang identik. |
| **2** | **Simpan `sub_kegiatan` ke Bank DPA** | `saveDpaAccountsToDB` sebelumnya tidak mengirim `program`, `kegiatan`, `sub_kegiatan`, `sumber_dana` ke `/api/dpa/accounts/save`, sehingga kolom `sub_kegiatan` di DB kosong. | **Sudah diperbaiki** di `Step2UploadDPA.jsx` (commit `36f5fe6`). Data lama yang masih kosong tetap perlu *re-upload* DPA atau dibantu fallback pencocokan MAK + Pagu + Uraian. |
| **3** | **Endpoint DSS Jarak di `backend-new`** | `VendorDistanceBadge.jsx` memanggil `POST /api/dss/evaluate-distance` & `POST /api/vendor-locations`, namun handler belum tersedia di `backend-new/internal/handlers/*.go` (*silent fail* jika `backend` lama tidak aktif). | **Wajib** pastikan endpoint `/api/dss/evaluate-distance` & `/api/vendor-locations` aktif di backend yang dipakai bot, serta jangan lakukan *silent fail* di respons bot (beri info jelas jika lokasi penyedia belum lengkap). |
| **4** | **Pencarian Berjenjang `survey-service`** | Pencarian sebelumnya langsung melompat dari lokal ke nasional (memilih penyedia 2.591 km jauhnya untuk jasa komputer). | **Sudah diperbaiki** di `survey-service/server.js` (commit `9a998a0`) dengan tahap `fallback-regional` dan tie-breaker kedekatan wilayah. |
| **5** | **Validasi Teks `Sub Kegiatan` dari PDF** | `dpa-parser` terkadang menggabungkan baris `Sumber Pendanaan ...` ke string `sub_kegiatan`. | **Sudah ditangani** di validasi frontend; perlu disterilkan juga di `dpa-parser/main.py` agar data DB bersih sejak awal untuk konsumsi bot. |
| **6** | **Template Dokumen Server-Side** | Saat ini template **BAHP / DPP / Nota Dinas** berada di frontend React (`BahpDocument.jsx`, `BahpTemplates.js`). | **Wajib** ekstrak menjadi generator HTML server-side (Go template / Node template) agar bot bisa menghasilkan PDF tanpa membuka browser React. |
| **7** | **Sinkronisasi Deploy VPS (`/opt/pbjv1`)** | Direktori `/opt/pbjv1` di VPS bukan *git repository* dan `frontend` memakai `COPY dist`, sehingga `git pull` tidak berjalan otomatis. | Pertimbangkan inisialisasi git atau skrip deploy standar agar update `bot-service`, `backend`, dan `survey-service` selalu sinkron. |

---

## 6. Kebutuhan Non-Fungsional
- **Asinkron & Responsif:** Proses `survey-service` (Puppeteer) berjalan di antrean BullMQ/Redis; bot mengirim progres/notifikasi setelah job selesai tanpa memblokir user lain.
- **Keamanan:** Enkripsi/hashing PIN, rate-limit OTP/PIN, validasi `telegram_id` pada setiap *callback_query* dan pesan teks, serta pencatatan audit trail.
- **Hybrid Fallback:** Untuk input tabel massal (seperti edit manual RAK 12 bulan), bot selalu menyertakan tombol *deep link* menuju URL paket di Web (`https://propbj.web.id/ppk/persiapan?paketId=...`).

---

## 7. Roadmap Implementasi
- **Fase 1 (Fondasi & Keamanan):** Migrasi tabel `users` (`email`, `telegram_id`, `bot_pin_hash`), layanan Email OTP, serta kerangka `bot-service` + AI Tool Calling.
- **Fase 2 (Read & Preparation Flow):** Integrasi perintah `/paket`, cek SIRUP/MAK/RAK, konfirmasi item, lokasi, dan waktu pelaksanaan.
- **Fase 3 (Survei & DSS Integration):** Integrasi asinkron `survey-service`, evaluasi jarak DSS (`/api/dss/evaluate-distance`), pemilihan penyedia, dan e-negosiasi via chat.
- **Fase 4 (Document Generator & Finalisasi):** Server-side HTML-to-PDF (`/render-pdf`), pengemasan `.zip`, pengiriman ke Telegram, dan tombol `[✓ Tandai Paket Selesai]`.
