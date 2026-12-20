/**
 * Penjadwal: berjalan setiap SCHEDULER_INTERVAL_MS (default 30 detik).
 *  1. Kirim pengingat yang sudah jatuh tempo (ditahan selama jam tenang).
 *  2. Ringkasan pagi untuk tiap pengguna.
 *  3. Review mingguan.
 *
 * Bila server sempat mati, pengingat yang terlewat tetap dikirim saat hidup lagi,
 * tetapi hanya satu per tugas (yang paling baru) agar tidak membanjiri chat.
 */
import { and, eq, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import type { Api } from "grammy";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { loginTokens, reminders, tasks, users, type User } from "./db/schema.js";
import { buildTodayText } from "./bot/handlers/lists.js";
import { esc, progressBar, taskLine } from "./bot/format.js";
import { reminderActions } from "./bot/keyboards.js";
import { formatDue, inQuietHours, now, parseHHMM, relativeDay } from "./lib/time.js";
import { computeProgress, listProjects } from "./services/projects.js";
import { listDoneTasks, listOpenTasks, OPEN_STATUSES } from "./services/tasks.js";

const KIND_LABEL: Record<string, string> = {
  "H-7": "Seminggu lagi",
  "H-3": "3 hari lagi",
  "H-1": "Besok deadline",
  H0: "Deadline hari ini",
  snooze: "Pengingat",
};

async function safeSend(api: Api, user: User, text: string, extra: Parameters<Api["sendMessage"]>[2] = {}) {
  try {
    await api.sendMessage(user.telegramId, text, { parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra });
    return true;
  } catch (e) {
    const msg = String(e);
    console.error(`[scheduler] gagal kirim ke ${user.telegramId}:`, msg);
    // Pengguna memblokir bot -> nonaktifkan agar tidak dicoba terus
    if (msg.includes("bot was blocked") || msg.includes("user is deactivated")) {
      await db.update(users).set({ isActive: false }).where(eq(users.id, user.id));
    }
    return false;
  }
}

export async function processReminders(api: Api) {
  const due = await db
    .select({ r: reminders, t: tasks, u: users })
    .from(reminders)
    .innerJoin(tasks, eq(tasks.id, reminders.taskId))
    .innerJoin(users, eq(users.id, tasks.userId))
    .where(and(isNull(reminders.sentAt), lte(reminders.remindAt, new Date()), eq(users.isActive, true)));

  // Kelompokkan per tugas
  const byTask = new Map<number, typeof due>();
  for (const row of due) byTask.set(row.t.id, [...(byTask.get(row.t.id) ?? []), row]);

  for (const rows of byTask.values()) {
    const { t, u } = rows[0];
    const ids = rows.map((x) => x.r.id);
    const isOpen = (OPEN_STATUSES as readonly string[]).includes(t.status);
    if (!isOpen) {
      await db.update(reminders).set({ sentAt: new Date() }).where(inArray(reminders.id, ids));
      continue;
    }
    if (inQuietHours(now(u.timezone), u.quietStart, u.quietEnd)) continue; // tunggu jam tenang selesai

    const latest = rows.reduce((a, b) => (a.r.remindAt > b.r.remindAt ? a : b));
    const label = KIND_LABEL[latest.r.kind] ?? "Pengingat";
    const lines = [`⏰ <b>${label}</b>`, "", `<b>${esc(t.title)}</b>`];
    if (t.dueAt) lines.push(`📅 ${formatDue(t.dueAt, u.timezone, t.allDay)} (${relativeDay(t.dueAt, u.timezone, t.allDay)})`);
    if (t.notes) lines.push(`📝 ${esc(t.notes.slice(0, 300))}${t.notes.length > 300 ? "…" : ""}`);
    const ok = await safeSend(api, u, lines.join("\n"), { reply_markup: reminderActions(t) });
    if (ok) await db.update(reminders).set({ sentAt: new Date() }).where(inArray(reminders.id, ids));
  }
}

/** true bila jam `target` (HH:mm) sudah lewat hari ini tapi belum lewat 3 jam (untuk catch-up). */
function isDueNow(localNow: ReturnType<typeof now>, target: string): boolean {
  const t = parseHHMM(target);
  if (!t) return false; // "off"
  const at = localNow.set({ hour: t.hour, minute: t.minute, second: 0, millisecond: 0 });
  const diff = localNow.diff(at, "minutes").minutes;
  return diff >= 0 && diff < 180;
}

export async function processSummaries(api: Api) {
  const all = await db.query.users.findMany({ where: eq(users.isActive, true) });
  for (const u of all) {
    const local = now(u.timezone);
    const today = local.toISODate()!;
    if (inQuietHours(local, u.quietStart, u.quietEnd)) continue;

    // Ringkasan pagi
    if (u.lastDailySummaryOn !== today && isDueNow(local, u.dailySummaryTime)) {
      await db.update(users).set({ lastDailySummaryOn: today }).where(eq(users.id, u.id));
      const { text } = await buildTodayText(u);
      const projects = await listProjects(u.id, "active");
      const projText = projects.length
        ? `\n<b>📁 Proyek aktif</b>\n${projects.map((p) => `${esc(p.name)}  ${progressBar(computeProgress(p).percent)}  /p${p.id}`).join("\n")}`
        : "";
      await safeSend(api, u, `☀️ <b>Selamat pagi!</b> ${local.toFormat("cccc, d LLLL")}\n\n${text || "Tidak ada deadline hari ini 🎉"}\n${projText}`);
    }

    // Review mingguan
    if (local.weekday === u.weeklyReviewDay && u.lastWeeklyReviewOn !== today && isDueNow(local, u.weeklyReviewTime)) {
      await db.update(users).set({ lastWeeklyReviewOn: today }).where(eq(users.id, u.id));
      await safeSend(api, u, await buildWeeklyReview(u));
    }
  }
}

export async function buildWeeklyReview(u: User): Promise<string> {
  const tz = u.timezone;
  const local = now(tz);
  const weekAgo = local.minus({ days: 7 }).startOf("day");
  const tomorrow = local.startOf("day").plus({ days: 1 });
  const [done, overdue, upcoming, projects] = await Promise.all([
    listDoneTasks(u.id, weekAgo.toJSDate(), 200),
    listOpenTasks(u.id, { overdue: true }),
    listOpenTasks(u.id, { from: tomorrow.toJSDate(), to: tomorrow.plus({ days: 7 }).toJSDate() }),
    listProjects(u.id, "active"),
  ]);

  const perCat = new Map<string, number>();
  for (const t of done) {
    const k = t.category ? `${t.category.emoji} ${t.category.name}` : "📌 Lainnya";
    perCat.set(k, (perCat.get(k) ?? 0) + 1);
  }
  const lines = ["📊 <b>Review mingguan</b>", ""];
  lines.push(`✅ Selesai 7 hari terakhir: <b>${done.length}</b>`);
  for (const [k, n] of perCat) lines.push(`   ${esc(k)}: ${n}`);
  lines.push("");
  if (overdue.length) {
    lines.push(`⚠️ <b>Masih terlambat (${overdue.length})</b>`, ...overdue.slice(0, 15).map((t) => taskLine(t, tz)), "");
  }
  lines.push(`🗓 <b>Minggu depan (${upcoming.length})</b>`);
  lines.push(...(upcoming.length ? upcoming.slice(0, 20).map((t) => taskLine(t, tz)) : ["Belum ada deadline."]));
  if (projects.length) {
    lines.push("", "📁 <b>Proyek</b>");
    for (const p of projects) lines.push(`${esc(p.name)}  ${progressBar(computeProgress(p).percent)}  /p${p.id}`);
  }
  lines.push("", "<i>Ada yang belum tercatat? Tambahkan sekarang dengan /t</i>");
  return lines.join("\n");
}

/** Bersihkan pengingat lama & token kedaluwarsa (sekali sehari cukup, murah). */
async function housekeeping() {
  const cutoff = new Date(Date.now() - 30 * 24 * 3600_000);
  await db.delete(reminders).where(and(lte(reminders.remindAt, cutoff), isNotNull(reminders.sentAt)));
  await db.delete(loginTokens).where(lte(loginTokens.expiresAt, new Date()));
}

export function startScheduler(api: Api): () => void {
  let running = false;
  let lastHousekeeping = 0;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processReminders(api);
      await processSummaries(api);
      if (Date.now() - lastHousekeeping > 24 * 3600_000) {
        lastHousekeeping = Date.now();
        await housekeeping();
      }
    } catch (e) {
      console.error("[scheduler] error:", e);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, config.schedulerIntervalMs);
  void tick();
  return () => clearInterval(timer);
}
