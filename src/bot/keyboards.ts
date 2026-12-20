/**
 * Keyboard inline. Format callback data (maks 64 byte):
 *   t:<aksi>:<taskId>         aksi tugas (done, snz1h, snzd, det, date, cat, pri, del, delok, undo, prog, norec)
 *   d:<taskId>:<pilihan>      pilih tanggal (today, tmr, lusa, d3, wk, none, cal, type)
 *   cal:<taskId>:<yyyyMM>     navigasi kalender
 *   cd:<taskId>:<yyyyMMdd>    pilih tanggal dari kalender
 *   tm:<taskId>:<yyyyMMdd>:<HHmm|all|type>  pilih jam
 *   c:<taskId>:<catId|0>      pilih kategori
 *   p:<taskId>:<low|medium|high>
 *   fw:<taskId>:<yyyyMMddHHmm|yyyyMMdd>     pakai tanggal yang terdeteksi dari pesan forward
 *   pr:<aksi>:<projectId>     aksi proyek (det, done, arch, act)
 *   ms:<milestoneId>          centang/batal milestone
 */
import { InlineKeyboard } from "grammy";
import type { DateTime } from "luxon";
import type { Category, Milestone, Task } from "../db/schema.js";

export function taskActions(t: Task): InlineKeyboard {
  const kb = new InlineKeyboard();
  if (t.status === "done") {
    kb.text("↩️ Buka lagi", `t:undo:${t.id}`).text("🗑 Hapus", `t:del:${t.id}`);
    return kb;
  }
  kb.text("✅ Selesai", `t:done:${t.id}`);
  kb.text(t.status === "in_progress" ? "⏸ Belum mulai" : "🔧 Kerjakan", `t:prog:${t.id}`).row();
  kb.text("📅 Deadline", `t:date:${t.id}`).text("🏷 Kategori", `t:cat:${t.id}`).text("⚡ Prioritas", `t:pri:${t.id}`).row();
  if (t.recurrence) kb.text("⏹ Stop berulang", `t:norec:${t.id}`);
  kb.text("🗑 Hapus", `t:del:${t.id}`);
  return kb;
}

export function reminderActions(t: Task): InlineKeyboard {
  return new InlineKeyboard()
    .text("✅ Selesai", `t:done:${t.id}`)
    .text("⏰ 1 jam", `t:snz1h:${t.id}`)
    .text("🌅 Besok", `t:snzd:${t.id}`)
    .row()
    .text("📅 Undur deadline", `t:date:${t.id}`)
    .text("ℹ️ Detail", `t:det:${t.id}`);
}

export function confirmDelete(id: number): InlineKeyboard {
  return new InlineKeyboard().text("Ya, hapus", `t:delok:${id}`).text("Batal", `t:det:${id}`);
}

export function datePicker(id: number, detected?: { label: string; code: string }): InlineKeyboard {
  const kb = new InlineKeyboard();
  if (detected) kb.text(`📌 ${detected.label}`, `fw:${id}:${detected.code}`).row();
  return kb
    .text("Hari ini", `d:${id}:today`)
    .text("Besok", `d:${id}:tmr`)
    .text("Lusa", `d:${id}:lusa`)
    .row()
    .text("3 hari lagi", `d:${id}:d3`)
    .text("Minggu depan", `d:${id}:wk`)
    .row()
    .text("🗓 Pilih di kalender", `d:${id}:cal`)
    .text("⌨️ Ketik", `d:${id}:type`)
    .row()
    .text("Tanpa deadline", `d:${id}:none`);
}

const WEEK_HEADER = ["Sn", "Sl", "Rb", "Km", "Jm", "Sb", "Mg"];

export function calendar(id: number, month: DateTime, today: DateTime): InlineKeyboard {
  const kb = new InlineKeyboard();
  const first = month.startOf("month");
  const prev = first.minus({ months: 1 }).toFormat("yyyyMM");
  const next = first.plus({ months: 1 }).toFormat("yyyyMM");
  kb.text("‹", `cal:${id}:${prev}`).text(first.setLocale("id").toFormat("LLLL yyyy"), "noop").text("›", `cal:${id}:${next}`).row();
  WEEK_HEADER.forEach((h) => kb.text(h, "noop"));
  kb.row();
  const dim = first.daysInMonth ?? 30;
  for (let i = 1; i < first.weekday; i++) kb.text(" ", "noop");
  for (let d = 1; d <= dim; d++) {
    const day = first.set({ day: d });
    const isToday = day.hasSame(today, "day");
    kb.text(isToday ? `•${d}•` : String(d), `cd:${id}:${day.toFormat("yyyyMMdd")}`);
    if (day.weekday === 7 && d !== dim) kb.row();
  }
  const last = first.set({ day: dim });
  for (let i = last.weekday; i < 7; i++) kb.text(" ", "noop");
  kb.row().text("« Kembali", `t:date:${id}`);
  return kb;
}

export function timePicker(id: number, ymd: string): InlineKeyboard {
  const kb = new InlineKeyboard().text("Sepanjang hari", `tm:${id}:${ymd}:all`).row();
  ["0800", "0900", "1000", "1300", "1500", "1600", "1900", "2100"].forEach((t, i) => {
    kb.text(`${t.slice(0, 2)}:${t.slice(2)}`, `tm:${id}:${ymd}:${t}`);
    if (i % 4 === 3) kb.row();
  });
  return kb.text("⌨️ Ketik jam", `tm:${id}:${ymd}:type`);
}

export function categoryPicker(id: number, cats: Category[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  cats.forEach((c, i) => {
    kb.text(`${c.emoji} ${c.name}`, `c:${id}:${c.id}`);
    if (i % 3 === 2) kb.row();
  });
  return kb.row().text("Tanpa kategori", `c:${id}:0`);
}

export function priorityPicker(id: number): InlineKeyboard {
  return new InlineKeyboard()
    .text("🔴 Tinggi", `p:${id}:high`)
    .text("🟡 Sedang", `p:${id}:medium`)
    .text("🟢 Rendah", `p:${id}:low`);
}

export function projectActions(projectId: number, ms: Milestone[], status: string): InlineKeyboard {
  const kb = new InlineKeyboard();
  ms.forEach((m) => kb.text(`${m.isDone ? "☑️" : "⬜"} ${m.title}`.slice(0, 60), `ms:${m.id}`).row());
  if (status === "active") kb.text("✅ Proyek selesai", `pr:done:${projectId}`).text("📦 Arsipkan", `pr:arch:${projectId}`);
  else kb.text("♻️ Aktifkan lagi", `pr:act:${projectId}`);
  return kb;
}
