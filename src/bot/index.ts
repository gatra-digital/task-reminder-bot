import { Bot, GrammyError, HttpError } from "grammy";
import { config, isAllowed } from "../config.js";
import { ensureUser } from "../services/users.js";
import type { BotContext } from "./context.js";
import { registerCallbacks } from "./handlers/callbacks.js";
import { registerListHandlers } from "./handlers/lists.js";
import { registerProjectHandlers } from "./handlers/projects.js";
import { registerSettingsHandlers } from "./handlers/settings.js";
import { registerTaskHandlers, registerTextFallback } from "./handlers/tasks.js";

export const HELP = [
  "🤖 <b>Bot Catatan Tugas</b>",
  "",
  "<b>Tambah</b>",
  "/t Judul ; tanggal jam ; kategori ; prioritas ; ulang",
  "<i>atau kirim teks biasa / forward undangan ke sini</i>",
  "",
  "<b>Lihat</b>",
  "/hari — terlambat, hari ini & besok",
  "/minggu — 7 hari ke depan",
  "/list [kategori] — semua tugas terbuka",
  "/telat — tugas terlambat",
  "/riwayat — selesai 7 hari terakhir",
  "/d12 — detail tugas #12",
  "",
  "<b>Ubah</b>",
  "/selesai 12 · /hapus 12",
  "/undur 12 senin depan 10:00",
  "/ubah 12 Judul baru ; besok ; tinggi",
  "",
  "<b>Proyek (progress)</b>",
  "/proyek · /proyek_baru · /ms · /p3",
  "",
  "<b>Lainnya</b>",
  "/kategori · /pengaturan · /dashboard",
  "",
  "<b>Format tanggal:</b> hari ini, besok, lusa, jumat, senin depan, 3 hari lagi, 05/01, 5 jan 2027, tgl 25, akhir bulan + jam 09:00 / jam 7 malam",
  "<b>Berulang:</b> harian, mingguan, bulanan, tiap tanggal 5, tiap senin dan kamis, tiap akhir bulan, tahunan",
  "<b>Prioritas:</b> tinggi / sedang / rendah (atau !tinggi di judul)",
].join("\n");

export function createBot(): Bot<BotContext> {
  const bot = new Bot<BotContext>(config.botToken);

  // Hanya chat pribadi + hanya pengguna yang diizinkan
  bot.use(async (ctx, next) => {
    const from = ctx.from;
    if (!from || from.is_bot) return;
    if (ctx.chat && ctx.chat.type !== "private") return;
    if (!isAllowed(from.id)) {
      if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: "Akses ditolak" });
      else if (ctx.message) {
        await ctx.reply(`🔒 Bot ini bersifat privat.\nID Telegram Anda: <code>${from.id}</code>`, { parse_mode: "HTML" });
      }
      return;
    }
    ctx.user = await ensureUser(from);
    if (!ctx.user.isActive) return;
    await next();
  });

  bot.command(["start", "help", "bantuan"], (ctx) => ctx.reply(HELP, { parse_mode: "HTML" }));

  registerTaskHandlers(bot);
  registerListHandlers(bot);
  registerProjectHandlers(bot);
  registerSettingsHandlers(bot);
  registerCallbacks(bot);
  registerTextFallback(bot); // harus paling akhir

  bot.catch((err) => {
    const e = err.error;
    if (e instanceof GrammyError) console.error("[bot] Telegram error:", e.description);
    else if (e instanceof HttpError) console.error("[bot] Network error:", e);
    else console.error("[bot] Error:", e);
    err.ctx.reply("⚠️ Terjadi kesalahan. Coba lagi sebentar.").catch(() => {});
  });

  return bot;
}

export async function setCommandMenu(bot: Bot<BotContext>) {
  await bot.api.setMyCommands([
    { command: "t", description: "Tambah tugas" },
    { command: "hari", description: "Tugas hari ini & terlambat" },
    { command: "minggu", description: "7 hari ke depan" },
    { command: "list", description: "Semua tugas terbuka" },
    { command: "telat", description: "Tugas terlambat" },
    { command: "proyek", description: "Proyek & progress" },
    { command: "riwayat", description: "Tugas selesai" },
    { command: "pengaturan", description: "Pengaturan notifikasi" },
    { command: "dashboard", description: "Link login dashboard" },
    { command: "help", description: "Bantuan" },
  ]);
}
