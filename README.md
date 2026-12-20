# Bot Catatan Tugas (Telegram)

Bot Telegram pribadi untuk mencatat tugas dan deadline, dengan pengingat bertingkat, tugas berulang, ringkasan harian, dan progress proyek. Dibuat untuk tiga peran: **Dosen**, **Server**, dan **Freelance**.

- **Bot** — Node.js + TypeScript + [grammY](https://grammy.dev)
- **Database** — PostgreSQL + [Drizzle ORM](https://orm.drizzle.team) (skema di `src/db/schema.ts`, bisa di-import dashboard Next.js)
- **Dashboard** — Next.js (menyusul, memakai template Anda)

## Fitur

| Fitur | Keterangan |
|---|---|
| Tambah cepat | `/t Judul ; tanggal ; kategori ; prioritas ; ulang`, atau kirim teks biasa |
| Mode tombol | Cukup `/t Judul`; tanggal, jam, dan kategori dipilih lewat tombol + kalender |
| Forward undangan | Teruskan pesan ke bot, tanggal & jam di pesan dideteksi otomatis |
| Pengingat bertingkat | Tinggi: H-7, H-3, H-1, hari-H · Sedang: H-3, H-1, hari-H · Rendah: H-1, hari-H |
| Tombol di notifikasi | ✅ Selesai · ⏰ Tunda 1 jam · 🌅 Tunda besok · 📅 Undur deadline |
| Tugas berulang | harian, mingguan, bulanan, tiap tanggal 5, tiap Senin & Kamis, akhir bulan, tahunan |
| Ringkasan pagi | Terlambat + hari ini + besok + progress proyek (default 06:30) |
| Review mingguan | Jumlah selesai per kategori, yang terlambat, rencana minggu depan |
| Jam tenang | Notifikasi ditahan (default 22:00–06:00) lalu dikirim setelahnya |
| Proyek & progress | Milestone berbobot → progress %; tanpa milestone → dari tugas selesai |
| Siap multi-user | Semua data terikat `user_id`; akses dibatasi `ALLOWED_TELEGRAM_IDS` |

## Instalasi di VPS (pm2)

Butuh Node.js 22+, PostgreSQL, dan pm2 (`npm i -g pm2`).

1. **Buat bot**: chat [@BotFather](https://t.me/BotFather) → `/newbot` → salin token.
2. **Buat database**:
   ```bash
   sudo apt install -y postgresql
   sudo -u postgres psql -c "CREATE USER taskbot PASSWORD 'GantiPasswordKuat123';" -c "CREATE DATABASE taskbot OWNER taskbot;"
   ```
3. **Siapkan konfigurasi** (di folder project):
   ```bash
   cp .env.example .env
   nano .env          # isi BOT_TOKEN dan DATABASE_URL
   ```
   `DATABASE_URL=postgres://taskbot:GantiPasswordKuat123@localhost:5432/taskbot`
4. **Build & jalankan**:
   ```bash
   npm ci
   npm run build
   pm2 start ecosystem.config.cjs
   pm2 logs task-reminder-bot          # tunggu "bot @... berjalan (long polling)"
   ```
5. **Dapatkan ID Telegram Anda**: kirim pesan apa saja ke bot. Bot membalas *"Bot ini bersifat privat. ID Telegram Anda: 12345678"*. Masukkan ID itu ke `ALLOWED_TELEGRAM_IDS` di `.env`, lalu:
   ```bash
   pm2 restart task-reminder-bot
   ```
6. **Simpan agar jalan lagi setelah reboot**: `pm2 save` (dan `pm2 startup` sekali per VPS bila belum).
7. Kirim `/start` ke bot. Selesai.

Migrasi database berjalan otomatis setiap bot start. Bot memakai *long polling*, jadi **tidak memakai port**, dan tidak perlu domain, HTTPS, atau aturan nginx.

⚠️ Jalankan **satu instance saja** (`instances: 1`, mode `fork` di `ecosystem.config.cjs`). Dua instance, atau bot yang masih jalan di laptop dengan token yang sama, menyebabkan error `409 Conflict` dan pengingat terkirim dobel.

**Update kode**:
```bash
npm ci && npm run build && pm2 restart task-reminder-bot
```

**Backup**:
```bash
pg_dump -U taskbot -h localhost taskbot > backup-$(date +%F).sql
```

## Menjalankan di laptop (development)

```bash
cp .env.example .env        # isi BOT_TOKEN, ALLOWED_TELEGRAM_IDS, DATABASE_URL
npm install
npm run dev                 # auto-reload
```

Butuh PostgreSQL lokal (mis. dari Laragon).

## Contoh pemakaian

```
/t Isi LKB ; 05/01 09:00 ; dosen ; tinggi
/t Laporan BKD ; tiap tanggal 25 ; dosen
/t Perpanjang SSL server klien ; jumat ; server
/t Deploy API #freelance !tinggi ; besok jam 7 malam
/t Cek backup harian ; setiap hari kerja ; server
/t Submit artikel jurnal ; 15 februari 2027 ; dosen ; catatan: Jurnal Teknologi, Sinta 2
Rapat prodi besok jam 10        ← teks biasa juga dianggap tugas baru
```

**Format tanggal**: `hari ini`, `besok`, `lusa`, `jumat`, `senin depan`, `3 hari lagi`, `2 minggu lagi`, `05/01`, `5/1/2027`, `2027-01-05`, `5 jan`, `5 Januari 2027`, `tgl 25`, `akhir bulan`
**Format jam**: `09:00`, `9.30`, `jam 9`, `pukul 14.00`, `jam 7 malam`, `3 sore`
**Prioritas**: `tinggi` / `sedang` / `rendah`, atau `!tinggi` di dalam judul
**Kategori**: `dosen` / `server` / `freelance`, atau `#dosen` di dalam judul
**Catatan**: tanggal dengan titik (`05.01`) dibaca sebagai **jam**, jadi pakai `/` atau `-` untuk tanggal.

## Daftar perintah

| Perintah | Fungsi |
|---|---|
| `/t` `/tambah` | Tambah tugas |
| `/hari` | Terlambat + hari ini + besok |
| `/besok` · `/minggu` | Tugas besok · 7 hari ke depan |
| `/list [kategori]` | Semua tugas terbuka, dikelompokkan per kategori |
| `/telat` · `/riwayat` | Tugas terlambat · selesai 7 hari terakhir |
| `/d12` | Detail tugas #12 + tombol aksi (bisa diketuk dari daftar) |
| `/selesai 12 13` | Tandai selesai (tugas berulang otomatis dibuat ulang) |
| `/undur 12 senin depan 10:00` | Ubah deadline |
| `/ubah 12 Judul baru ; besok ; tinggi` | Ubah judul/tanggal/kategori/prioritas/catatan |
| `/ubah 12 ; tanpa deadline` · `/ubah 12 ; stop berulang` | Hapus deadline · hentikan pengulangan |
| `/hapus 12` | Hapus tugas |
| `/proyek` · `/proyek selesai` · `/proyek arsip` | Daftar proyek + progress |
| `/proyek_baru Nama ; klien: X ; 31/01 ; freelance ; repo: url` | Buat proyek |
| `/ms 3 API backend ; 40` | Tambah milestone (bobot 40) ke proyek 3 |
| `/p3` | Detail proyek, ketuk milestone untuk mencentang |
| `/ms_hapus 7` | Hapus milestone |
| `/kategori` · `/kategori_baru riset Penelitian 🔬` | Lihat / tambah kategori |
| `/pengaturan` · `/set ...` | Ringkasan pagi, review mingguan, jam tenang, zona waktu |
| `/dashboard` | Link login dashboard sekali pakai |

## Progress proyek

- **Ada milestone** → `progress = total bobot milestone selesai / total bobot`.
  Contoh: Desain DB (10) ✅ + API (40) ✅ + Frontend (50) ⬜ → **50%**.
- **Belum ada milestone** → `tugas selesai / total tugas proyek`.
- Tugas dihubungkan ke proyek dengan `; proyek 3` saat `/t`.

Rencana tahap 2: webhook GitHub/GitLab (issue ditutup / PR di-merge → progress otomatis). Kolom `projects.repo_url` sudah disiapkan.

## Struktur

```
task-reminder-bot/
├── ecosystem.config.cjs     # konfigurasi pm2
├── .env.example
├── drizzle/                 # migrasi SQL (dibuat drizzle-kit)
├── src/
│   ├── index.ts             # entry: migrasi → bot → penjadwal
│   ├── config.ts
│   ├── scheduler.ts         # pengingat, ringkasan pagi, review mingguan
│   ├── db/schema.ts         # ← skema yang juga dipakai dashboard
│   ├── lib/                 # parser tanggal, aturan berulang, rencana pengingat
│   ├── services/            # logika tugas, proyek, pengguna
│   └── bot/                 # perintah, tombol, format pesan
└── test/                    # unit test + uji end-to-end
```

Mengubah skema: edit `src/db/schema.ts` → `npm run db:generate` → migrasi baru otomatis diterapkan saat bot start.

## Tes

```bash
npm test                                                     # unit test (parser, berulang, pengingat)
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/test_db npm test   # + uji end-to-end
```

⚠️ Uji end-to-end **mengosongkan** database yang dipakai, jadi gunakan database khusus tes.

## Integrasi dashboard (untuk tahap berikutnya)

- Dashboard membaca database yang sama. Import skema dari `src/db/schema.ts`.
- Login lewat perintah `/dashboard`: bot mengirim link `DASHBOARD_URL/auth/telegram?token=...`. Dashboard harus:
  1. menghitung `sha256(token)` (hex) lalu mencari di tabel `login_tokens` dengan `used_at IS NULL` dan `expires_at > now()`;
  2. mengisi `used_at`, lalu membuat sesi (cookie) untuk `user_id` tersebut.
- Semua query dashboard wajib difilter `user_id` sesi yang login.
