/**
 * Uji end-to-end tanpa jaringan: update Telegram disimulasikan, panggilan API
 * Telegram dicegat, database memakai PostgreSQL sungguhan.
 *
 * Jalankan:  TEST_DATABASE_URL=postgres://... npm test
 * (Tanpa TEST_DATABASE_URL, tes ini dilewati.)
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

const DB_URL = process.env.TEST_DATABASE_URL;
const USER_ID = 111111;

describe("integrasi bot + database", { skip: !DB_URL }, () => {
  // diisi di before()
  let bot: any;
  let db: any;
  let schema: any;
  let pool: any;
  let sched: any;
  let calls: { method: string; payload: any }[] = [];
  let updateId = 1;
  let msgId = 100;

  const lastText = () => {
    const c = [...calls].reverse().find((x) => x.method === "sendMessage" || x.method === "editMessageText");
    return c?.payload.text as string;
  };
  const lastKeyboard = (): string[] => {
    const c = [...calls].reverse().find((x) => x.method === "sendMessage" || x.method === "editMessageText");
    return (c?.payload.reply_markup?.inline_keyboard ?? []).flat().map((b: any) => b.callback_data);
  };
  const from = { id: USER_ID, is_bot: false, first_name: "Budi", username: "budi" };
  const chat = { id: USER_ID, type: "private" as const, first_name: "Budi" };

  async function send(text: string, extra: Record<string, unknown> = {}) {
    calls = [];
    const entities = text.startsWith("/") ? [{ type: "bot_command", offset: 0, length: text.split(/\s/)[0].length }] : undefined;
    await bot.handleUpdate({
      update_id: updateId++,
      message: { message_id: msgId++, date: Math.floor(Date.now() / 1000), chat, from, text, entities, ...extra },
    });
  }
  async function press(data: string) {
    calls = [];
    await bot.handleUpdate({
      update_id: updateId++,
      callback_query: {
        id: String(updateId),
        from,
        chat_instance: "x",
        data,
        message: { message_id: 50, date: Math.floor(Date.now() / 1000), chat, text: "old" },
      },
    });
  }

  before(async () => {
    process.env.BOT_TOKEN = "123456:TEST";
    process.env.DATABASE_URL = DB_URL;
    process.env.ALLOWED_TELEGRAM_IDS = String(USER_ID);
    process.env.DASHBOARD_URL = ""; // jangan terpengaruh .env lokal
    const dbMod = await import("../src/db/index.js");
    db = dbMod.db;
    pool = dbMod.pool;
    schema = dbMod.schema;
    await pool.query("drop schema if exists public cascade; create schema public; drop schema if exists drizzle cascade;");
    await dbMod.runMigrations();
    const { createBot } = await import("../src/bot/index.js");
    sched = await import("../src/scheduler.js");
    bot = createBot();
    bot.botInfo = { id: 1, is_bot: true, first_name: "Bot", username: "test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false };
    bot.api.config.use(async (_prev: any, method: string, payload: any) => {
      calls.push({ method, payload });
      if (method === "sendMessage") {
        return { ok: true, result: { message_id: msgId++, date: 0, chat, text: payload.text } };
      }
      return { ok: true, result: true };
    });
  });

  after(async () => {
    await pool.end();
  });

  test("akses ditolak untuk ID lain", async () => {
    calls = [];
    await bot.handleUpdate({
      update_id: updateId++,
      message: { message_id: 1, date: 0, chat: { id: 999, type: "private", first_name: "X" }, from: { id: 999, is_bot: false, first_name: "X" }, text: "halo" },
    });
    assert.match(lastText(), /privat/);
    assert.match(lastText(), /999/);
  });

  test("/start membuat user + kategori default", async () => {
    await send("/start");
    assert.match(lastText(), /Bot Catatan Tugas/);
    const cats = await db.select().from(schema.categories);
    assert.deepEqual(cats.map((c: any) => c.code).sort(), ["dosen", "freelance", "server"]);
  });

  test("/t satu baris lengkap -> tersimpan + 4 pengingat (prioritas tinggi)", async () => {
    await send("/t Isi LKB ; 05/01 09:00 ; dosen ; tinggi ; bulanan");
    assert.match(lastText(), /Tugas tersimpan/);
    assert.match(lastText(), /setiap tanggal 5/);
    const [t] = await db.select().from(schema.tasks);
    assert.equal(t.recurrence, "monthly:5");
    assert.equal(t.priority, "high");
    const rems = await db.select().from(schema.reminders);
    assert.equal(rems.length, 4);
  });

  test("mode tombol: tanggal -> jam -> kategori", async () => {
    await send("/t Rapat prodi");
    assert.match(lastText(), /Kapan deadline/);
    const kb = lastKeyboard();
    const tmr = kb.find((d) => d.endsWith(":tmr"))!;
    const id = Number(tmr.split(":")[1]);

    await press(tmr);
    assert.match(lastText(), /Jam berapa/);
    const nine = lastKeyboard().find((d) => d.endsWith(":0900"))!;

    await press(nine);
    assert.match(lastText(), /kategori apa/);
    const dosen = await db.query.categories.findFirst({ where: (c: any, { eq }: any) => eq(c.code, "dosen") });

    await press(`c:${id}:${dosen.id}`);
    assert.match(lastText(), /Tersimpan/);
    assert.match(lastText(), /09:00/);
    assert.match(lastText(), /Dosen/);
  });

  test("kalender inline bisa dibuka & dinavigasi", async () => {
    await send("/t Coba kalender");
    const cal = lastKeyboard().find((d) => d.endsWith(":cal"))!;
    await press(cal);
    const kb = lastKeyboard();
    assert.ok(kb.some((d) => d.startsWith("cd:")));
    const nextMonth = kb.filter((d) => d.startsWith("cal:"))[1];
    await press(nextMonth);
    assert.ok(lastKeyboard().some((d) => d.startsWith("cd:")));
  });

  test("ketik tanggal manual", async () => {
    await send("/t Ketik manual");
    const typeBtn = lastKeyboard().find((d) => d.endsWith(":type"))!;
    await press(typeBtn);
    await send("5 januari 2027 jam 10");
    assert.match(lastText(), /kategori apa/);
    assert.match(lastText(), /05 Jan 2027 10:00/);
  });

  test("forward undangan -> tanggal terdeteksi", async () => {
    const invite = "Undangan Rapat Koordinasi Akreditasi\nHari/Tanggal: Rabu, 7 Januari 2027\nPukul 13.30 WIB\nTempat: Ruang Rapat FT";
    await send(invite, { forward_origin: { type: "hidden_user", sender_user_name: "Sekretariat", date: 0 } });
    assert.match(lastText(), /Tanggal terdeteksi/);
    const fw = lastKeyboard().find((d) => d.startsWith("fw:"))!;
    assert.match(fw, /202701071330$/);
    await press(fw);
    assert.match(lastText(), /kategori apa/);
    const t = await db.query.tasks.findFirst({ where: (x: any, { eq }: any) => eq(x.source, "forward") });
    assert.equal(t.title, "Undangan Rapat Koordinasi Akreditasi");
    assert.match(t.notes, /Ruang Rapat FT/);
  });

  test("teks biasa = tambah cepat", async () => {
    await send("Backup database server klien ; besok ; server");
    assert.match(lastText(), /Tugas tersimpan/);
    assert.match(lastText(), /Server/);
  });

  test("/hari, /minggu, /list, /telat", async () => {
    await send("/hari");
    assert.match(lastText(), /Besok/);
    await send("/minggu");
    assert.match(lastText(), /7 hari ke depan/);
    await send("/list");
    assert.match(lastText(), /Tugas terbuka/);
    assert.match(lastText(), /\/d\d+/);
    await send("/list dosen");
    assert.doesNotMatch(lastText(), /Backup database/);
    await send("/telat");
    assert.ok(lastText());
  });

  test("selesaikan tugas berulang -> tugas berikutnya dibuat", async () => {
    const lkb = await db.query.tasks.findFirst({ where: (x: any, { eq }: any) => eq(x.title, "Isi LKB") });
    await send(`/selesai ${lkb.id}`);
    assert.match(lastText(), /✅ Isi LKB/);
    assert.match(lastText(), /berikutnya: .*05 Feb/);
    const all = await db.query.tasks.findMany({ where: (x: any, { eq }: any) => eq(x.title, "Isi LKB") });
    assert.equal(all.length, 2);
    assert.equal(all.filter((x: any) => x.status === "done").length, 1);
    assert.equal(all[1].seriesId, lkb.id);
  });

  test("/ubah dan /undur", async () => {
    const t = await db.query.tasks.findFirst({ where: (x: any, { eq }: any) => eq(x.title, "Ketik manual") });
    await send(`/ubah ${t.id} Ketik manual (revisi) ; rendah ; catatan: cek email`);
    assert.match(lastText(), /revisi/);
    assert.match(lastText(), /Rendah/);
    assert.match(lastText(), /cek email/);
    await send(`/undur ${t.id} 10/01 08:00`);
    assert.match(lastText(), /Deadline diubah/);
    assert.match(lastText(), /10 Jan 2027 08:00/);
  });

  test("proyek + milestone + progress", async () => {
    await send("/proyek_baru Website Toko ; klien: PT Maju ; 31/01");
    assert.match(lastText(), /dibuat/);
    const p = await db.query.projects.findFirst();
    await send(`/ms ${p.id} Desain database ; 10`);
    await send(`/ms ${p.id} API backend ; 40`);
    await send(`/ms ${p.id} Frontend ; 50`);
    assert.match(lastText(), /0%/);
    const ms = await db.query.milestones.findMany();
    await press(`ms:${ms[0].id}`);
    await press(`ms:${ms[1].id}`);
    assert.match(lastText(), /50%/);
    await send(`/t Fix bug login ; besok ; proyek ${p.id}`);
    await send(`/p${p.id}`);
    assert.match(lastText(), /Fix bug login/);
    await send("/proyek");
    assert.match(lastText(), /Website Toko/);
  });

  test("tombol pengingat: tunda & selesai", async () => {
    const t = await db.query.tasks.findFirst({ where: (x: any, { eq }: any) => eq(x.title, "Rapat prodi") });
    await press(`t:snz1h:${t.id}`);
    assert.match(lastText(), /Diingatkan lagi jam/);
    await press(`t:done:${t.id}`);
    assert.match(lastText(), /Selesai/);
    const rems = await db.query.reminders.findMany({ where: (r: any, { eq, and, isNull }: any) => and(eq(r.taskId, t.id), isNull(r.sentAt)) });
    assert.equal(rems.length, 0);
  });

  test("penjadwal: kirim pengingat jatuh tempo, hanya satu per tugas", async () => {
    await send("/set tenang off");
    const { eq } = await import("drizzle-orm");
    const t = await db.query.tasks.findFirst({ where: (x: any, { eq }: any) => eq(x.title, "Backup database server klien") });
    // Simulasi server mati: dua pengingat terlewat
    await db.insert(schema.reminders).values([
      { taskId: t.id, remindAt: new Date(Date.now() - 3600_000), kind: "H-3" },
      { taskId: t.id, remindAt: new Date(Date.now() - 60_000), kind: "H-1" },
    ]);
    calls = [];
    await sched.processReminders(bot.api);
    const sent = calls.filter((c) => c.method === "sendMessage");
    assert.equal(sent.length, 1);
    assert.match(sent[0].payload.text, /Besok deadline/);
    assert.ok(sent[0].payload.reply_markup.inline_keyboard.flat().some((b: any) => b.callback_data === `t:done:${t.id}`));
    calls = [];
    await sched.processReminders(bot.api);
    assert.equal(calls.length, 0, "tidak dikirim dua kali");
    void eq;
  });

  test("penjadwal: jam tenang menahan pengingat", async () => {
    await send("/set tenang 00:00-23:59");
    const t = await db.query.tasks.findFirst({ where: (x: any, { eq }: any) => eq(x.title, "Backup database server klien") });
    await db.insert(schema.reminders).values({ taskId: t.id, remindAt: new Date(Date.now() - 1000), kind: "snooze" });
    calls = [];
    await sched.processReminders(bot.api);
    assert.equal(calls.length, 0);
    await send("/set tenang off");
    calls = [];
    await sched.processReminders(bot.api);
    assert.equal(calls.filter((c) => c.method === "sendMessage").length, 1);
  });

  test("penjadwal: ringkasan pagi & review mingguan sekali per hari", async () => {
    const { DateTime } = await import("luxon");
    const local = DateTime.now().setZone("Asia/Jakarta").minus({ minutes: 1 });
    await send(`/set pagi ${local.toFormat("HH:mm")}`);
    await send(`/set review ${["", "senin", "selasa", "rabu", "kamis", "jumat", "sabtu", "minggu"][local.weekday]} ${local.toFormat("HH:mm")}`);
    calls = [];
    await sched.processSummaries(bot.api);
    const sent = calls.filter((c) => c.method === "sendMessage").map((c) => c.payload.text);
    assert.equal(sent.length, 2);
    assert.match(sent[0], /Selamat pagi/);
    assert.match(sent[0], /Website Toko/);
    assert.match(sent[1], /Review mingguan/);
    calls = [];
    await sched.processSummaries(bot.api);
    assert.equal(calls.length, 0);
  });

  test("/dashboard tanpa DASHBOARD_URL memberi pesan jelas", async () => {
    await send("/dashboard");
    assert.match(lastText(), /DASHBOARD_URL/);
  });

  test("user yang pernah memblokir bot aktif lagi saat menulis lagi", async () => {
    await db.update(schema.users).set({ isActive: false });
    await send("/start");
    assert.match(lastText(), /Bot Catatan Tugas/);
    const u = await db.query.users.findFirst();
    assert.equal(u.isActive, true);
  });

  test("token login dashboard: sah sekali, lalu ditolak", async () => {
    const users = await import("../src/services/users.js");
    const u = await db.query.users.findFirst();
    const token = await users.createLoginToken(u.id);
    assert.equal((await users.consumeLoginToken(token))?.id, u.id);
    assert.equal(await users.consumeLoginToken(token), undefined);
    assert.equal(await users.consumeLoginToken(await users.createLoginToken(u.id, -1000)), undefined);
    assert.equal(await users.consumeLoginToken("salah"), undefined);
  });

  test("kalender: listTasksDueBetween memuat tugas selesai, bukan yang dibatalkan", async () => {
    const t = await import("../src/services/tasks.js");
    const u = await db.query.users.findFirst();
    const all = await t.listTasksDueBetween(u.id, new Date(0), new Date(Date.UTC(2100, 0)));
    assert.ok(all.length > 0);
    assert.ok(all.some((x: any) => x.status === "done"));
    assert.ok(all.every((x: any) => x.status !== "cancelled" && x.userId === u.id));
  });

  test("/pengaturan & /kategori_baru", async () => {
    await send("/kategori_baru riset Penelitian 🔬");
    assert.match(lastText(), /ditambahkan/);
    await send("/t Submit jurnal #riset ; 15/02");
    assert.match(lastText(), /Penelitian/);
    await send("/pengaturan");
    assert.match(lastText(), /Zona waktu/);
  });
});
