/**
 * Alur "mode tombol" setelah tugas dibuat:
 *   belum ada tanggal  -> tanya tanggal (lalu jam)
 *   belum ada kategori -> tanya kategori
 *   selesai            -> tampilkan ringkasan + tombol aksi
 */
import { and, count, eq, isNull } from "drizzle-orm";
import { db } from "../db/index.js";
import { reminders } from "../db/schema.js";
import { formatDue } from "../lib/time.js";
import { getCategories } from "../services/users.js";
import type { TaskWithCategory } from "../services/tasks.js";
import { respond, type BotContext } from "./context.js";
import { esc, taskDetail } from "./format.js";
import { categoryPicker, datePicker, taskActions } from "./keyboards.js";

export async function askDate(ctx: BotContext, task: TaskWithCategory, edit: boolean, detected?: { label: string; code: string }, header = "") {
  const text = `${header}📅 Kapan deadline <b>${esc(task.title)}</b>?`;
  await respond(ctx, text, datePicker(task.id, detected), edit);
}

export async function askCategory(ctx: BotContext, task: TaskWithCategory, edit: boolean) {
  const cats = await getCategories(ctx.user.id);
  const due = task.dueAt ? `\n📅 ${formatDue(task.dueAt, ctx.user.timezone, task.allDay)}` : "";
  await respond(ctx, `🏷 Masuk kategori apa?\n<b>${esc(task.title)}</b>${due}`, categoryPicker(task.id, cats), edit);
}

export async function showTask(ctx: BotContext, task: TaskWithCategory, edit: boolean, header = "") {
  const [{ n }] = await db
    .select({ n: count() })
    .from(reminders)
    .where(and(eq(reminders.taskId, task.id), isNull(reminders.sentAt)));
  let text = `${header}${taskDetail(task, ctx.user.timezone)}`;
  if (task.status !== "done" && task.dueAt) text += `\n🔔 ${n} pengingat terjadwal`;
  await respond(ctx, text, taskActions(task), edit);
}

export async function afterCreate(ctx: BotContext, task: TaskWithCategory, header = "", detected?: { label: string; code: string }) {
  if (!task.dueAt && !task.recurrence) return askDate(ctx, task, false, detected, header);
  if (!task.categoryId) return askCategory(ctx, task, false);
  return showTask(ctx, task, false, "✅ <b>Tugas tersimpan</b>\n\n" + header);
}

export async function afterDate(ctx: BotContext, task: TaskWithCategory, edit: boolean) {
  if (!task.categoryId) return askCategory(ctx, task, edit);
  return showTask(ctx, task, edit, "✅ <b>Tersimpan</b>\n\n");
}
