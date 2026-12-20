# CLAUDE.md — Bot Catatan Tugas (Telegram)

Konteks proyek untuk Claude Code. Baca ini sebelum mengubah kode.

## Latar belakang

Pemilik proyek bekerja sebagai **dosen**, **pengelola server (remote)**, dan **freelance software engineer**.
Masalah utamanya: sering lupa tugas & deadline — administratif dosen (pengisian LKB, laporan BKD,
undangan acara, jadwal publikasi artikel) dan deadline pekerjaan server/freelance.

Solusi: bot Telegram sebagai "aplikasi mobile" (tanpa membuat app sendiri) + notifikasi,
ditambah dashboard web. Prinsip desain: **mencatat harus secepat mungkin** dan **pengingat harus tepat**.

## Keputusan yang sudah diambil

- Untuk sementara dipakai **sendiri**, tapi harus **siap multi-user** (semua data terikat `user_id`;
  akses dibatasi `ALLOWED_TELEGRAM_IDS`, nanti bisa `OPEN_REGISTRATION=true`).
- **Tidak memakai Google Calendar** → bot berfungsi sebagai kalender. (Ekspor `.ics` = tahap 2.)
- **Perintah baku & gratis**, tanpa AI/LLM. Tanggal di-parse dengan parser Indonesia buatan sendiri.
- Stack: **Node.js + TypeScript (ESM)**, **grammY**, **PostgreSQL**, **Drizzle ORM**, **luxon**.
  - Awalnya direncanakan Prisma; diganti Drizzle (murni JS, ringan, skema bisa di-import Next.js).
- Dashboard: **Next.js**, memakai **template milik pemilik proyek** (belum disambungkan).
- Bot memakai **long polling** (tidak perlu domain/HTTPS). Deploy dengan **pm2** di VPS (`ecosystem.config.cjs`, 1 instance mode fork; tidak memakai port).
- Zona waktu default **Asia/Jakarta**. Semua teks antarmuka berbahasa **Indonesia**.

## Status

✅ Selesai (MVP bot): tambah tugas (satu baris & mode tombol + kalender inline), forward undangan
dengan deteksi tanggal, kategori (Dosen/Server/Freelance + kustom), prioritas, pengingat bertingkat,
tombol Selesai/Tunda di notifikasi, tugas berulang, ringkasan pagi, review mingguan, jam tenang,
proyek + milestone berbobot → progress %, link login dashboard (`/dashboard`, magic link).

✅ Dashboard MVP di `../task-reminder-dashboard` (template Minimals): login token, Beranda, Tugas
(filter + tandai selesai/buka lagi), Kalender (FullCalendar), Proyek + milestone. Dashboard meng-import
`src/services/*` bot lewat alias `@bot/*`, jadi **ubah signature service = cek dashboard juga**
(`npx tsc --noEmit` di folder dashboard). `config.botToken` sengaja berupa getter agar dashboard
tidak butuh BOT_TOKEN.

⏳ Berikutnya:
1. Dashboard tahap 2: edit tugas (lewat `updateTask`), pengaturan user & kategori, statistik/arsip.
2. Tahap 2: webhook GitHub/GitLab → progress otomatis (kolom `projects.repo_url` sudah ada),
   ekspor `.ics`, mungkin monitoring server.

Belum diuji: koneksi ke Telegram asli dan deploy pm2 di VPS.

## Perintah

```bash
npm install
npm run dev            # jalankan bot (butuh .env, lihat .env.example)
npm run typecheck
npm test               # unit test
TEST_DATABASE_URL=postgres://... npm test   # + uji end-to-end (MENGOSONGKAN database itu!)
npm run db:generate    # setelah mengubah src/db/schema.ts → buat migrasi SQL di drizzle/
```

Produksi (VPS): `.env` → `npm ci && npm run build` → `pm2 start ecosystem.config.cjs` → `pm2 save`.
Migrasi diterapkan otomatis saat bot start (`runMigrations()` di `src/index.ts`).
Bot macet setelah "menjalankan migrasi" tanpa error = Node tidak bisa menghubungi Telegram
(batas 250 ms per percobaan koneksi di Node 20+); `ecosystem.config.cjs` sudah memperpanjangnya via
`NODE_OPTIONS`. Ubah `env` di ecosystem → `pm2 delete` lalu `pm2 start` (restart saja tidak cukup).

## Struktur

```
src/
  index.ts              entry: migrasi → bot → penjadwal
  config.ts             env vars
  scheduler.ts          loop tiap 30 dtk: pengingat, ringkasan pagi, review mingguan, housekeeping
  db/schema.ts          SKEMA (users, categories, tasks, reminders, projects, milestones, login_tokens)
  lib/dates.ts          parser tanggal/jam Indonesia + deteksi tanggal di teks undangan
  lib/recurrence.ts     aturan berulang: daily | weekly:1,3 | monthly:5 | monthly:last | yearly:MM-dd
  lib/reminderPlan.ts   jadwal pengingat per prioritas (tinggi H-7,H-3,H-1,H0 · sedang H-3,H-1,H0 · rendah H-1,H0)
  lib/commandParser.ts  parser "/t Judul ; tanggal ; kategori ; prioritas ; ulang" (urutan bebas)
  services/             logika tugas, proyek, pengguna (SELALU filter user_id)
  bot/                  handler perintah, callback tombol, keyboard, format pesan (HTML)
test/                   parser.test.ts (unit), integration.test.ts (simulasi update Telegram + Postgres)
```

## Konvensi penting

- Waktu disimpan UTC (`timestamptz`); konversi ke `user.timezone` hanya di aplikasi.
- Tugas tanpa jam: `all_day = true`, `due_at` = 23:59 waktu lokal hari itu.
- Pengingat H-n dikirim jam `REMINDER_MORNING` (default 08:00); hari-H untuk tugas berjam = 1 jam sebelumnya.
- Jam tenang menahan notifikasi (tidak dibuang). Pengingat yang terlewat saat server mati → hanya yang
  terbaru per tugas yang dikirim.
- Menyelesaikan tugas berulang membuat tugas berikutnya (`series_id` = id tugas pertama).
- Progress proyek: milestone berbobot bila ada; jika tidak, tugas selesai / total tugas.
- Callback data tombol (maks 64 byte) didokumentasikan di `src/bot/keyboards.ts`.
- `/d<id>` dan `/p<id>` adalah perintah yang bisa diketuk dari daftar (ditangani dengan `bot.hears`).
- Teks biasa (bukan perintah) = tambah tugas cepat; handler fallback didaftarkan PALING AKHIR.
- Tanggal dengan titik (`05.01`) dibaca sebagai jam; tanggal memakai `/` atau `-`.
- `users.is_active=false` = user memblokir bot (dipasang penjadwal) atau dicabut admin. User yang
  masih ada di `ALLOWED_TELEGRAM_IDS` otomatis aktif lagi saat menulis ke bot; mencabut akses =
  hapus dari `ALLOWED_TELEGRAM_IDS` **dan** set `is_active=false` (memutus sesi dashboard).
- Setiap fitur baru: tambahkan tes di `test/`.

## Kontrak login dashboard

Perintah `/dashboard` mengirim `DASHBOARD_URL/auth/telegram?token=<token>`
(`createLoginToken` / `consumeLoginToken` di `services/users.ts`). Dashboard harus:
1. hitung `sha256(token)` (hex) → cari di `login_tokens` dengan `used_at IS NULL` dan `expires_at > now()`;
2. isi `used_at`, buat sesi (cookie) untuk `user_id` tersebut;
3. semua query dashboard WAJIB difilter `user_id` sesi.
