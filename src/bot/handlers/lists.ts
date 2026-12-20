import type { Bot } from "grammy";
import type { User } from "../../db/schema.js";
import { now } from "../../lib/time.js";
import { listDoneTasks, listOpenTasks, type TaskWithCategory } from "../../services/tasks.js";
import { getCategories } from "../../services/users.js";
import { argsOf, sendLong, type BotContext } from "../context.js";
import { catLabel, taskLine } from "../format.js";

function section(title: string, items: TaskWithCategory[], tz: string, showDate = true): string {
  if (!items.length) return "";
  return `<b>${title} (${items.length})</b>\n${items.map((t) => taskLine(t, tz, { showDate })).join("\n")}\n`;
}

/** Ringkasan "hari ini": terlambat + hari ini. Dipakai juga oleh ringkasan pagi. */
export async function buildTodayText(user: User): Promise<{ text: string; total: number }> {
  const tz = user.timezone;
  const today = now(tz).startOf("day");
  const tomorrow = today.plus({ days: 1 });
  const [overdue, todays, tmr, noDate] = await Promise.all([
    listOpenTasks(user.id, { to: today.toJSDate() }),
    listOpenTasks(user.id, { from: today.toJSDate(), to: tomorrow.toJSDate() }),
    listOpenTasks(user.id, { from: tomorrow.toJSDate(), to: tomorrow.plus({ days: 1 }).toJSDate() }),
    listOpenTasks(user.id, { noDate: true }),
  ]);
  const parts = [
    section("⚠️ Terlambat", overdue, tz),
    section("📌 Hari ini", todays, tz, false),
    section("🗓 Besok", tmr, tz, false),
  ].filter(Boolean);
  if (noDate.length) parts.push(`<i>+ ${noDate.length} tugas tanpa deadline → /list</i>`);
  return { text: parts.join("\n"), total: overdue.length + todays.length };
}

export function registerListHandlers(bot: Bot<BotContext>) {
  bot.command(["hari", "today"], async (ctx) => {
    const { text } = await buildTodayText(ctx.user);
    const date = now(ctx.user.timezone).toFormat("cccc, d LLLL yyyy");
    await sendLong(ctx, `📋 <b>${date}</b>\n\n${text || "Tidak ada tugas untuk hari ini 🎉"}`);
  });

  bot.command("besok", async (ctx) => {
    const tz = ctx.user.timezone;
    const tmr = now(tz).startOf("day").plus({ days: 1 });
    const items = await listOpenTasks(ctx.user.id, { from: tmr.toJSDate(), to: tmr.plus({ days: 1 }).toJSDate() });
    await sendLong(ctx, `🗓 <b>Besok, ${tmr.toFormat("d LLLL")}</b>\n\n${items.map((t) => taskLine(t, tz, { showDate: false })).join("\n") || "Kosong 🎉"}`);
  });

  bot.command(["minggu", "pekan"], async (ctx) => {
    const tz = ctx.user.timezone;
    const start = now(tz).startOf("day");
    const items = await listOpenTasks(ctx.user.id, { from: start.toJSDate(), to: start.plus({ days: 7 }).toJSDate() });
    const overdue = await listOpenTasks(ctx.user.id, { to: start.toJSDate() });
    const lines = [`🗓 <b>7 hari ke depan</b>`, ""];
    if (overdue.length) lines.push(section("⚠️ Terlambat", overdue, tz));
    for (let i = 0; i < 7; i++) {
      const d = start.plus({ days: i });
      const dayItems = items.filter((t) => t.dueAt && t.dueAt >= d.toJSDate() && t.dueAt < d.plus({ days: 1 }).toJSDate());
      if (!dayItems.length) continue;
      const label = i === 0 ? "Hari ini" : i === 1 ? "Besok" : d.toFormat("cccc, d LLL");
      lines.push(`<b>${label}</b>`, ...dayItems.map((t) => taskLine(t, tz, { showDate: false })), "");
    }
    if (!items.length && !overdue.length) lines.push("Tidak ada deadline dalam 7 hari 🎉");
    await sendLong(ctx, lines.join("\n"));
  });

  bot.command(["telat", "terlambat"], async (ctx) => {
    const items = await listOpenTasks(ctx.user.id, { overdue: true });
    await sendLong(ctx, items.length ? section("⚠️ Terlambat", items, ctx.user.timezone) : "Tidak ada tugas terlambat 👍");
  });

  // /list  atau  /list dosen
  bot.command(["list", "semua"], async (ctx) => {
    const tz = ctx.user.timezone;
    const cats = await getCategories(ctx.user.id);
    const arg = argsOf(ctx).toLowerCase().replace(/^#/, "");
    const filterCat = arg ? cats.find((c) => c.code === arg || c.name.toLowerCase() === arg) : undefined;
    if (arg && !filterCat) {
      return void ctx.reply(`Kategori "${arg}" tidak ada. Kategori: ${cats.map((c) => c.code).join(", ")}`);
    }
    const items = await listOpenTasks(ctx.user.id, { categoryId: filterCat?.id, limit: 200 });
    if (!items.length) return void ctx.reply("Belum ada tugas terbuka 🎉");

    const groups = new Map<string, TaskWithCategory[]>();
    for (const t of items) {
      const key = t.category ? catLabel(t.category) : "📌 Tanpa kategori";
      groups.set(key, [...(groups.get(key) ?? []), t]);
    }
    const lines = [`📋 <b>Tugas terbuka (${items.length})</b>`, ""];
    for (const [k, list] of groups) lines.push(`<b>${k}</b>`, ...list.map((t) => taskLine(t, tz)), "");
    lines.push("<i>Ketuk /d&lt;nomor&gt; untuk detail & aksi</i>");
    await sendLong(ctx, lines.join("\n"));
  });

  bot.command("riwayat", async (ctx) => {
    const tz = ctx.user.timezone;
    const since = now(tz).startOf("day").minus({ days: 7 }).toJSDate();
    const items = await listDoneTasks(ctx.user.id, since, 50);
    await sendLong(ctx, items.length ? `✅ <b>Selesai 7 hari terakhir (${items.length})</b>\n\n${items.map((t) => taskLine(t, tz, { showDate: false })).join("\n")}` : "Belum ada tugas selesai dalam 7 hari terakhir.");
  });
}
