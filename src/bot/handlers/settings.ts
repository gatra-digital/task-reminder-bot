import { createHash, randomBytes } from "node:crypto";
import type { Bot } from "grammy";
import { config } from "../../config.js";
import { db } from "../../db/index.js";
import { categories, loginTokens } from "../../db/schema.js";
import { WEEKDAYS } from "../../lib/dates.js";
import { isValidZone, parseHHMM, hhmm } from "../../lib/time.js";
import { getCategories, updateUser } from "../../services/users.js";
import { argsOf, type BotContext } from "../context.js";
import { esc } from "../format.js";

const DAY_NAMES = ["", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];

function normTime(s: string): string | null {
  const p = parseHHMM(s.replace(/^jam\s*/i, ""));
  return p ? hhmm(p.hour, p.minute) : null;
}

export function registerSettingsHandlers(bot: Bot<BotContext>) {
  bot.command(["pengaturan", "settings"], async (ctx) => {
    const u = ctx.user;
    const off = (v: string) => (parseHHMM(v) ? v : "nonaktif");
    await ctx.reply(
      [
        "⚙️ <b>Pengaturan</b>",
        "",
        `🌍 Zona waktu: <code>${u.timezone}</code>`,
        `☀️ Ringkasan pagi: <b>${off(u.dailySummaryTime)}</b>`,
        `📊 Review mingguan: <b>${DAY_NAMES[u.weeklyReviewDay]} ${off(u.weeklyReviewTime)}</b>`,
        `🌙 Jam tenang: <b>${u.quietStart === u.quietEnd ? "nonaktif" : `${u.quietStart}–${u.quietEnd}`}</b>`,
        `🔔 Pengingat H-n dikirim jam <b>${config.reminderMorning}</b>`,
        "",
        "<b>Ubah:</b>",
        "<code>/set pagi 06:30</code>  (atau <code>/set pagi off</code>)",
        "<code>/set review minggu 19:00</code>",
        "<code>/set tenang 22:00-06:00</code>  (atau <code>off</code>)",
        "<code>/set zona Asia/Makassar</code>",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });

  bot.command("set", async (ctx) => {
    const [key, ...rest] = argsOf(ctx).toLowerCase().split(/\s+/);
    const val = rest.join(" ");
    const u = ctx.user;
    try {
      if (key === "pagi") {
        const t = val === "off" ? "off" : normTime(val);
        if (!t) throw new Error("Format jam: 06:30");
        await updateUser(u.id, { dailySummaryTime: t });
        return void ctx.reply(t === "off" ? "Ringkasan pagi dimatikan." : `☀️ Ringkasan pagi jam ${t}.`);
      }
      if (key === "review") {
        if (val === "off") {
          await updateUser(u.id, { weeklyReviewTime: "off" });
          return void ctx.reply("Review mingguan dimatikan.");
        }
        const [dayRaw, timeRaw] = val.split(/\s+/);
        const day = WEEKDAYS[dayRaw];
        const t = normTime(timeRaw ?? "19:00");
        if (!day || !t) throw new Error("Contoh: /set review minggu 19:00");
        await updateUser(u.id, { weeklyReviewDay: day, weeklyReviewTime: t });
        return void ctx.reply(`📊 Review mingguan: ${DAY_NAMES[day]} ${t}.`);
      }
      if (key === "tenang") {
        if (val === "off") {
          await updateUser(u.id, { quietStart: "00:00", quietEnd: "00:00" });
          return void ctx.reply("Jam tenang dimatikan.");
        }
        const [a, b] = val.split(/\s*[-–]\s*/);
        const s = normTime(a ?? "");
        const e = normTime(b ?? "");
        if (!s || !e) throw new Error("Contoh: /set tenang 22:00-06:00");
        await updateUser(u.id, { quietStart: s, quietEnd: e });
        return void ctx.reply(`🌙 Jam tenang ${s}–${e}. Notifikasi ditahan dan dikirim setelahnya.`);
      }
      if (key === "zona") {
        const tz = rest.join(" ").trim();
        const original = argsOf(ctx).split(/\s+/)[1] ?? tz; // pertahankan huruf besar
        if (!isValidZone(original)) throw new Error("Contoh: Asia/Jakarta, Asia/Makassar, Asia/Jayapura");
        await updateUser(u.id, { timezone: original });
        return void ctx.reply(`🌍 Zona waktu: ${original}`);
      }
      throw new Error("Ketik /pengaturan untuk melihat pilihan.");
    } catch (e) {
      await ctx.reply(`⚠️ ${(e as Error).message}`);
    }
  });

  bot.command("kategori", async (ctx) => {
    const cats = await getCategories(ctx.user.id);
    await ctx.reply(
      [
        "🏷 <b>Kategori</b>",
        ...cats.map((c) => `${c.emoji} ${esc(c.name)} — <code>${c.code}</code>  (/list ${c.code})`),
        "",
        "Tambah: <code>/kategori_baru riset Penelitian 🔬</code>",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });

  bot.command("kategori_baru", async (ctx) => {
    const m = /^([\p{L}\p{N}_-]+)\s+(.+?)(?:\s+(\p{Extended_Pictographic}\uFE0F?))?$/u.exec(argsOf(ctx));
    if (!m) return void ctx.reply("Pakai: <code>/kategori_baru kode Nama [emoji]</code>", { parse_mode: "HTML" });
    const cats = await getCategories(ctx.user.id);
    const r = await db
      .insert(categories)
      .values({ userId: ctx.user.id, code: m[1].toLowerCase(), name: m[2], emoji: m[3] ?? "📌", sortOrder: cats.length + 1 })
      .onConflictDoNothing()
      .returning();
    await ctx.reply(r.length ? `Kategori ${m[3] ?? "📌"} ${m[2]} ditambahkan.` : "Kode kategori sudah dipakai.");
  });

  // Link login sekali pakai ke dashboard web
  bot.command("dashboard", async (ctx) => {
    if (!config.dashboardUrl) return void ctx.reply("DASHBOARD_URL belum diatur di file .env.");
    const token = randomBytes(32).toString("base64url");
    await db.insert(loginTokens).values({
      userId: ctx.user.id,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 10 * 60_000),
    });
    await ctx.reply(`🔐 Link login dashboard (berlaku 10 menit, sekali pakai):\n${config.dashboardUrl}/auth/telegram?token=${token}`, {
      link_preview_options: { is_disabled: true },
    });
  });
}
