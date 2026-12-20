import type { Category, Milestone, Priority, Task } from "../db/schema.js";
import { describeRule } from "../lib/recurrence.js";
import { formatDue, relativeDay, toLocal } from "../lib/time.js";
import type { ProgressInfo, ProjectFull } from "../services/projects.js";

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export const PRIORITY_LABEL: Record<Priority, string> = { high: "🔴 Tinggi", medium: "🟡 Sedang", low: "🟢 Rendah" };
const PRIORITY_MARK: Record<Priority, string> = { high: "🔴 ", medium: "", low: "" };

export function catLabel(c: Category | null | undefined): string {
  return c ? `${c.emoji} ${esc(c.name)}` : "—";
}

export function progressBar(percent: number, width = 10): string {
  const filled = Math.round((percent / 100) * width);
  return `${"▰".repeat(filled)}${"▱".repeat(width - filled)} ${percent}%`;
}

/** Satu baris tugas untuk daftar. Perintah /d{id} bisa diketuk untuk membuka detail. */
export function taskLine(t: Task & { category?: Category | null }, tz: string, opts: { showDate?: boolean } = {}): string {
  const showDate = opts.showDate ?? true;
  const parts: string[] = [];
  const statusIcon = t.status === "done" ? "✅" : t.status === "in_progress" ? "🔧" : t.category?.emoji ?? "▫️";
  let line = `${statusIcon} ${PRIORITY_MARK[t.priority]}<b>${esc(t.title)}</b>`;
  if (t.dueAt && showDate) {
    const overdue = t.status !== "done" && t.dueAt.getTime() < Date.now();
    parts.push(`${overdue ? "⚠️" : "📅"} ${formatDue(t.dueAt, tz, t.allDay)} (${relativeDay(t.dueAt, tz, t.allDay)})`);
  } else if (t.dueAt && !t.allDay) {
    parts.push(`🕒 ${toLocal(t.dueAt, tz).toFormat("HH:mm")}`);
  }
  if (t.recurrence) parts.push("🔁");
  if (parts.length) line += `\n     ${parts.join(" · ")}`;
  line += `  /d${t.id}`;
  return line;
}

export function taskDetail(t: Task & { category?: Category | null }, tz: string): string {
  const lines = [`<b>${esc(t.title)}</b>  <code>#${t.id}</code>`, ""];
  const status = { todo: "Belum dikerjakan", in_progress: "🔧 Sedang dikerjakan", done: "✅ Selesai", cancelled: "Dibatalkan" }[t.status];
  lines.push(`📍 Status: ${status}`);
  lines.push(
    t.dueAt
      ? `📅 Deadline: ${formatDue(t.dueAt, tz, t.allDay)} (${relativeDay(t.dueAt, tz, t.allDay)})`
      : "📅 Deadline: —",
  );
  lines.push(`🏷 Kategori: ${catLabel(t.category)}`);
  lines.push(`⚡ Prioritas: ${PRIORITY_LABEL[t.priority]}`);
  if (t.recurrence) lines.push(`🔁 Berulang: ${describeRule(t.recurrence)}`);
  if (t.projectId) lines.push(`📁 Proyek: /p${t.projectId}`);
  if (t.notes) lines.push("", `📝 ${esc(t.notes)}`);
  return lines.join("\n");
}

export function projectLine(p: ProjectFull, prog: ProgressInfo, tz: string): string {
  let s = `📁 <b>${esc(p.name)}</b>${p.client ? ` — ${esc(p.client)}` : ""}\n     ${progressBar(prog.percent)}`;
  if (p.dueAt) s += ` · 📅 ${formatDue(p.dueAt, tz, true)} (${relativeDay(p.dueAt, tz, true)})`;
  s += `  /p${p.id}`;
  return s;
}

export function projectDetail(p: ProjectFull, prog: ProgressInfo, openTasks: Task[], tz: string): string {
  const lines = [`📁 <b>${esc(p.name)}</b>  <code>P${p.id}</code>`];
  if (p.client) lines.push(`👤 Klien: ${esc(p.client)}`);
  if (p.category) lines.push(`🏷 ${catLabel(p.category)}`);
  if (p.dueAt) lines.push(`📅 Deadline: ${formatDue(p.dueAt, tz, true)} (${relativeDay(p.dueAt, tz, true)})`);
  if (p.repoUrl) lines.push(`🔗 ${esc(p.repoUrl)}`);
  lines.push("", `<b>Progress:</b> ${progressBar(prog.percent)}`);
  if (prog.basis === "milestone") lines.push(`<i>${prog.done}/${prog.total} milestone selesai (berdasarkan bobot)</i>`);
  else if (prog.basis === "task") lines.push(`<i>${prog.done}/${prog.total} tugas selesai — tambahkan milestone agar lebih akurat</i>`);
  else lines.push(`<i>Belum ada milestone. Tambah: /ms ${p.id} Judul ; bobot</i>`);

  if (p.milestones.length) {
    lines.push("", "<b>Milestone</b> (ketuk tombol untuk centang):");
    p.milestones.forEach((m: Milestone) => lines.push(`${m.isDone ? "☑️" : "⬜"} ${esc(m.title)} <i>(bobot ${m.weight}, id ${m.id})</i>`));
  }
  if (openTasks.length) {
    lines.push("", "<b>Tugas terbuka:</b>");
    openTasks.forEach((t) => lines.push(`▫️ ${esc(t.title)}${t.dueAt ? ` — ${formatDue(t.dueAt, tz, t.allDay)}` : ""} /d${t.id}`));
  }
  return lines.join("\n");
}
