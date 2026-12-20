import type { Bot } from "grammy";
import { DateTime } from "luxon";
import { parseTaskInput } from "../../lib/commandParser.js";
import { extractTime, findDateInText, parseDateTime } from "../../lib/dates.js";
import { now } from "../../lib/time.js";
import { completeTask, createTask, deleteTask, getTask, updateTask, type UpdateTaskInput } from "../../services/tasks.js";
import { getCategories } from "../../services/users.js";
import { argsOf, clearPending, takePending, type BotContext } from "../context.js";
import { afterCreate, afterDate, showTask } from "../flow.js";
import { esc } from "../format.js";
import { formatDue } from "../../lib/time.js";
import { confirmDelete } from "../keyboards.js";

const ADD_USAGE = [
  "<b>Cara menambah tugas</b>",
  "",
  "<code>/t Judul ; tanggal jam ; kategori ; prioritas ; ulang</code>",
  "",
  "Contoh:",
  "• <code>/t Isi LKB ; 05/01 09:00 ; dosen ; tinggi</code>",
  "• <code>/t Perpanjang SSL server ; jumat ; server</code>",
  "• <code>/t Laporan BKD ; tiap tanggal 25 ; dosen</code>",
  "• <code>/t Deploy API #freelance !tinggi ; besok jam 7 malam</code>",
  "",
  "Cukup <code>/t Judul</code> juga bisa — sisanya dipilih lewat tombol.",
  "Atau kirim teks biasa / forward undangan langsung ke bot.",
].join("\n");

function parseIds(s: string): number[] {
  return s
    .split(/[\s,]+/)
    .map((x) => Number(x.replace(/^#/, "")))
    .filter((n) => Number.isInteger(n) && n > 0);
}

export async function addFromText(ctx: BotContext, text: string, extra: { source?: string; notes?: string; header?: string } = {}) {
  const user = ctx.user;
  const cats = await getCategories(user.id);
  const parsed = parseTaskInput(text, cats, now(user.timezone));
  if (!parsed.title) {
    await ctx.reply(ADD_USAGE, { parse_mode: "HTML" });
    return;
  }
  const task = await createTask(user, {
    title: parsed.title,
    notes: parsed.notes ?? extra.notes,
    categoryId: parsed.categoryId,
    projectId: parsed.projectId,
    priority: parsed.priority,
    due: parsed.due,
    recurrence: parsed.recurrence,
    source: extra.source,
  });
  let header = extra.header ?? "";
  if (parsed.unknown.length) header += `⚠️ Tidak dikenali (diabaikan): <i>${esc(parsed.unknown.join(" ; "))}</i>\n\n`;
  await afterCreate(ctx, task, header);
}

export function registerTaskHandlers(bot: Bot<BotContext>) {
  bot.command(["t", "tambah"], async (ctx) => {
    const text = argsOf(ctx);
    if (!text) return void ctx.reply(ADD_USAGE, { parse_mode: "HTML" });
    await addFromText(ctx, text);
  });

  // /d12 -> detail tugas
  bot.hears(/^\/d(\d+)(?:@\w+)?$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    const task = await getTask(ctx.user.id, id);
    if (!task) return void ctx.reply("Tugas tidak ditemukan.");
    await showTask(ctx, task, false);
  });

  bot.command("selesai", async (ctx) => {
    const ids = parseIds(argsOf(ctx));
    if (!ids.length) return void ctx.reply("Pakai: <code>/selesai 12</code> (boleh beberapa: <code>/selesai 12 13</code>)", { parse_mode: "HTML" });
    const lines: string[] = [];
    for (const id of ids) {
      const r = await completeTask(ctx.user, id);
      if (!r) {
        lines.push(`❓ #${id} tidak ditemukan`);
        continue;
      }
      lines.push(`✅ ${esc(r.task.title)}`);
      if (r.next?.dueAt) lines.push(`   🔁 berikutnya: ${formatDue(r.next.dueAt, ctx.user.timezone, r.next.allDay)} /d${r.next.id}`);
    }
    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });

  bot.command("hapus", async (ctx) => {
    const ids = parseIds(argsOf(ctx));
    if (ids.length === 1) {
      const t = await getTask(ctx.user.id, ids[0]);
      if (!t) return void ctx.reply("Tugas tidak ditemukan.");
      return void ctx.reply(`Hapus tugas <b>${esc(t.title)}</b>?`, { parse_mode: "HTML", reply_markup: confirmDelete(t.id) });
    }
    if (!ids.length) return void ctx.reply("Pakai: <code>/hapus 12</code>", { parse_mode: "HTML" });
    let n = 0;
    for (const id of ids) if (await deleteTask(ctx.user, id)) n++;
    await ctx.reply(`🗑 ${n} tugas dihapus.`);
  });

  // /undur 12 senin depan  -> ubah deadline
  bot.command(["undur", "jadwal"], async (ctx) => {
    const m = /^#?(\d+)\s+(.+)$/.exec(argsOf(ctx));
    if (!m) return void ctx.reply("Pakai: <code>/undur 12 senin depan 10:00</code>", { parse_mode: "HTML" });
    const due = parseDateTime(m[2], now(ctx.user.timezone));
    if (!due) return void ctx.reply("Tanggal tidak dikenali. Contoh: <code>besok 09:00</code>, <code>05/01</code>, <code>5 jan jam 10</code>", { parse_mode: "HTML" });
    const t = await updateTask(ctx.user, Number(m[1]), { due });
    if (!t) return void ctx.reply("Tugas tidak ditemukan.");
    await showTask(ctx, t, false, "📅 <b>Deadline diubah</b>\n\n");
  });

  // /ubah 12 Judul baru ; besok ; tinggi ; catatan: ...
  bot.command("ubah", async (ctx) => {
    const m = /^#?(\d+)\s*(.*)$/s.exec(argsOf(ctx));
    if (!m || !m[2]) {
      return void ctx.reply(
        "Pakai: <code>/ubah 12 Judul baru ; besok 10:00 ; tinggi</code>\nJudul boleh dikosongkan: <code>/ubah 12 ; server ; catatan: cek log</code>\nHapus deadline: <code>/ubah 12 ; tanpa deadline</code>",
        { parse_mode: "HTML" },
      );
    }
    const id = Number(m[1]);
    let rest = m[2];
    const patch: UpdateTaskInput = {};
    if (/;\s*(tanpa deadline|hapus deadline)\s*(;|$)/i.test(rest)) {
      patch.due = null;
      rest = rest.replace(/;\s*(tanpa deadline|hapus deadline)\s*(?=;|$)/i, "");
    }
    if (/;\s*(tidak berulang|stop berulang)\s*(;|$)/i.test(rest)) {
      patch.recurrence = null;
      rest = rest.replace(/;\s*(tidak berulang|stop berulang)\s*(?=;|$)/i, "");
    }
    const parsed = parseTaskInput(rest, await getCategories(ctx.user.id), now(ctx.user.timezone));
    if (parsed.title) patch.title = parsed.title;
    if (parsed.due) patch.due = parsed.due;
    if (parsed.categoryId) patch.categoryId = parsed.categoryId;
    if (parsed.priority) patch.priority = parsed.priority;
    if (parsed.recurrence) patch.recurrence = parsed.recurrence;
    if (parsed.projectId) patch.projectId = parsed.projectId;
    if (parsed.notes !== undefined) patch.notes = parsed.notes;
    const t = await updateTask(ctx.user, id, patch);
    if (!t) return void ctx.reply("Tugas tidak ditemukan.");
    const warn = parsed.unknown.length ? `⚠️ Tidak dikenali: <i>${esc(parsed.unknown.join(" ; "))}</i>\n\n` : "";
    await showTask(ctx, t, false, `✏️ <b>Tugas diperbarui</b>\n${warn}\n`);
  });
}

/** Didaftarkan paling akhir: teks biasa, forward, dan input yang sedang ditunggu. */
export function registerTextFallback(bot: Bot<BotContext>) {
  bot.on("message", async (ctx, next) => {
    const msg = ctx.message;
    const text = msg.text ?? msg.caption ?? "";
    const user = ctx.user;

    // 1) Sedang menunggu ketikan tanggal / jam
    const p = takePending(user.id);
    if (p && msg.text && !msg.text.startsWith("/") && !msg.forward_origin) {
      if (/^(batal|cancel)$/i.test(text.trim())) {
        clearPending(user.id);
        return void ctx.reply("Dibatalkan.");
      }
      if (p.type === "date") {
        const due = parseDateTime(text, now(user.timezone));
        if (!due) return void ctx.reply("Format tidak dikenali 🤔 Coba: <code>besok 09:00</code>, <code>05/01</code>, <code>5 jan jam 10</code> — atau ketik <code>batal</code>.", { parse_mode: "HTML" });
        clearPending(user.id);
        const t = await updateTask(user, p.taskId, { due });
        if (t) await afterDate(ctx, t, false);
        return;
      }
      if (p.type === "time") {
        const { time } = extractTime(/^\d{1,2}$/.test(text.trim()) ? `jam ${text.trim()}` : text);
        if (!time) return void ctx.reply("Jam tidak dikenali. Contoh: <code>09:30</code> atau <code>jam 2 siang</code>", { parse_mode: "HTML" });
        clearPending(user.id);
        const date = DateTime.fromFormat(p.ymd, "yyyyMMdd", { zone: user.timezone }).set({ hour: time.hour, minute: time.minute });
        const t = await updateTask(user, p.taskId, { due: { date, hasTime: true } });
        if (t) await afterDate(ctx, t, false);
        return;
      }
    }

    if (!text) return next();
    if (text.startsWith("/")) {
      return void ctx.reply("Perintah tidak dikenal. Ketik /help untuk daftar perintah.");
    }

    // 2) Pesan yang di-forward (mis. undangan rapat)
    if (msg.forward_origin) {
      const firstLine = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "Pesan diteruskan";
      const title = firstLine.length > 100 ? `${firstLine.slice(0, 97)}...` : firstLine;
      const task = await createTask(user, { title, notes: text.slice(0, 3500), source: "forward" });
      const found = findDateInText(text, now(user.timezone));
      const detected = found
        ? {
            label: found.hasTime ? found.date.setLocale("id").toFormat("ccc, dd LLL yyyy HH:mm") : found.date.setLocale("id").toFormat("ccc, dd LLL yyyy"),
            code: found.date.toFormat(found.hasTime ? "yyyyMMddHHmm" : "yyyyMMdd"),
          }
        : undefined;
      const header = `📨 Pesan diteruskan disimpan sebagai tugas <code>#${task.id}</code>.\nUbah judul: <code>/ubah ${task.id} Judul baru</code>\n\n${detected ? "Tanggal terdeteksi di pesan 👇\n" : ""}`;
      await afterCreate(ctx, task, header, detected);
      return;
    }

    // 3) Teks biasa -> tambah tugas cepat
    await addFromText(ctx, text);
  });
}

