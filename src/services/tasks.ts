import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, sql, type SQL } from "drizzle-orm";
import type { DateTime } from "luxon";
import { config } from "../config.js";
import { db } from "../db/index.js";
import { categories, projects, reminders, tasks, type Category, type Priority, type Task, type User } from "../db/schema.js";
import type { ParsedDateTime } from "../lib/dates.js";
import { firstOccurrence, nextOccurrence, normalizeRule } from "../lib/recurrence.js";
import { planReminders } from "../lib/reminderPlan.js";
import { endOfDayForAllDay, now, toLocal } from "../lib/time.js";

export type TaskWithCategory = Task & { category: Category | null };

export const OPEN_STATUSES = ["todo", "in_progress"] as const;

export interface CreateTaskInput {
  title: string;
  notes?: string | null;
  categoryId?: number | null;
  projectId?: number | null;
  priority?: Priority;
  due?: ParsedDateTime | null;
  recurrence?: string | null;
  source?: string;
}

function dueFields(due: ParsedDateTime): { dueAt: Date; allDay: boolean } {
  return due.hasTime
    ? { dueAt: due.date.toJSDate(), allDay: false }
    : { dueAt: endOfDayForAllDay(due.date).toJSDate(), allDay: true };
}

/** Pastikan kategori/proyek memang milik pengguna (penting saat multi-user). */
async function sanitizeRefs(userId: number, categoryId?: number | null, projectId?: number | null) {
  let cat: number | null = null;
  let proj: number | null = null;
  if (categoryId) {
    const c = await db.query.categories.findFirst({ where: and(eq(categories.id, categoryId), eq(categories.userId, userId)) });
    cat = c?.id ?? null;
  }
  if (projectId) {
    const p = await db.query.projects.findFirst({ where: and(eq(projects.id, projectId), eq(projects.userId, userId)) });
    proj = p?.id ?? null;
    if (p && !cat) cat = p.categoryId;
  }
  return { categoryId: cat, projectId: proj };
}

export async function createTask(user: User, input: CreateTaskInput): Promise<TaskWithCategory> {
  const tz = user.timezone;
  let dueAt: Date | null = null;
  let allDay = false;
  let recurrence = input.recurrence ?? null;

  if (input.due) {
    ({ dueAt, allDay } = dueFields(input.due));
  } else if (recurrence) {
    // Tugas berulang tanpa tanggal -> pakai kejadian pertama dari aturannya
    const loose = normalizeRule(recurrence, now(tz));
    const first = firstOccurrence(loose, now(tz));
    dueAt = endOfDayForAllDay(first).toJSDate();
    allDay = true;
  }
  if (recurrence && dueAt) recurrence = normalizeRule(recurrence, toLocal(dueAt, tz));

  const refs = await sanitizeRefs(user.id, input.categoryId, input.projectId);
  const [task] = await db
    .insert(tasks)
    .values({
      userId: user.id,
      title: input.title.slice(0, 300),
      notes: input.notes ?? null,
      categoryId: refs.categoryId,
      projectId: refs.projectId,
      priority: input.priority ?? "medium",
      dueAt,
      allDay,
      recurrence,
      source: input.source ?? "bot",
    })
    .returning();

  if (recurrence) await db.update(tasks).set({ seriesId: task.id }).where(eq(tasks.id, task.id));
  await rebuildReminders(task, user);
  return (await getTask(user.id, task.id))!;
}

export async function getTask(userId: number, id: number): Promise<TaskWithCategory | undefined> {
  return db.query.tasks.findFirst({
    where: and(eq(tasks.id, id), eq(tasks.userId, userId)),
    with: { category: true },
  });
}

export interface UpdateTaskInput {
  title?: string;
  notes?: string | null;
  categoryId?: number | null;
  projectId?: number | null;
  priority?: Priority;
  due?: ParsedDateTime | null; // null = hapus deadline
  recurrence?: string | null;
}

export async function updateTask(user: User, id: number, patch: UpdateTaskInput): Promise<TaskWithCategory | undefined> {
  const current = await getTask(user.id, id);
  if (!current) return undefined;
  const set: Partial<Task> = { updatedAt: new Date() };
  if (patch.title !== undefined) set.title = patch.title.slice(0, 300);
  if (patch.notes !== undefined) set.notes = patch.notes;
  if (patch.priority !== undefined) set.priority = patch.priority;
  if (patch.categoryId !== undefined || patch.projectId !== undefined) {
    const refs = await sanitizeRefs(
      user.id,
      patch.categoryId !== undefined ? patch.categoryId : current.categoryId,
      patch.projectId !== undefined ? patch.projectId : current.projectId,
    );
    if (patch.categoryId !== undefined) set.categoryId = refs.categoryId;
    if (patch.projectId !== undefined) set.projectId = refs.projectId;
  }
  if (patch.due !== undefined) {
    if (patch.due === null) {
      set.dueAt = null;
      set.allDay = false;
    } else {
      Object.assign(set, dueFields(patch.due));
    }
  }
  if (patch.recurrence !== undefined) set.recurrence = patch.recurrence;

  const dueAt = set.dueAt !== undefined ? set.dueAt : current.dueAt;
  if (set.recurrence && dueAt) set.recurrence = normalizeRule(set.recurrence, toLocal(dueAt, user.timezone));
  if (set.recurrence && !current.seriesId) set.seriesId = current.id;

  const [task] = await db.update(tasks).set(set).where(eq(tasks.id, id)).returning();
  if (patch.due !== undefined || patch.priority !== undefined) await rebuildReminders(task, user);
  return getTask(user.id, id);
}

/** Hapus pengingat yang belum terkirim lalu buat ulang sesuai deadline & prioritas. */
export async function rebuildReminders(task: Task, user: User): Promise<void> {
  await db.delete(reminders).where(and(eq(reminders.taskId, task.id), isNull(reminders.sentAt)));
  if (!task.dueAt || !OPEN_STATUSES.includes(task.status as (typeof OPEN_STATUSES)[number])) return;
  const plan = planReminders({
    due: toLocal(task.dueAt, user.timezone),
    allDay: task.allDay,
    priority: task.priority,
    now: now(user.timezone),
    morning: config.reminderMorning,
  });
  if (plan.length) await db.insert(reminders).values(plan.map((p) => ({ ...p, taskId: task.id })));
}

export interface CompleteResult {
  task: TaskWithCategory;
  next?: TaskWithCategory;
}

export async function completeTask(user: User, id: number): Promise<CompleteResult | undefined> {
  const current = await getTask(user.id, id);
  if (!current) return undefined;
  if (current.status === "done") return { task: current };

  await db.update(tasks).set({ status: "done", completedAt: new Date(), updatedAt: new Date() }).where(eq(tasks.id, id));
  await db.delete(reminders).where(and(eq(reminders.taskId, id), isNull(reminders.sentAt)));

  let next: TaskWithCategory | undefined;
  if (current.recurrence && current.dueAt) {
    const tz = user.timezone;
    const nextDue = nextOccurrence(current.recurrence, toLocal(current.dueAt, tz), now(tz));
    const [created] = await db
      .insert(tasks)
      .values({
        userId: user.id,
        title: current.title,
        notes: current.notes,
        categoryId: current.categoryId,
        projectId: current.projectId,
        priority: current.priority,
        dueAt: nextDue.toJSDate(),
        allDay: current.allDay,
        recurrence: current.recurrence,
        seriesId: current.seriesId ?? current.id,
        source: current.source,
      })
      .returning();
    await rebuildReminders(created, user);
    next = await getTask(user.id, created.id);
  }
  return { task: (await getTask(user.id, id))!, next };
}

export async function reopenTask(user: User, id: number): Promise<TaskWithCategory | undefined> {
  const [t] = await db
    .update(tasks)
    .set({ status: "todo", completedAt: null, updatedAt: new Date() })
    .where(and(eq(tasks.id, id), eq(tasks.userId, user.id)))
    .returning();
  if (!t) return undefined;
  await rebuildReminders(t, user);
  return getTask(user.id, id);
}

export async function setStatus(user: User, id: number, status: "todo" | "in_progress" | "cancelled") {
  const [t] = await db
    .update(tasks)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(tasks.id, id), eq(tasks.userId, user.id)))
    .returning();
  if (t) await rebuildReminders(t, user);
  return t;
}

/** Hentikan seri berulang: tugas ini tidak lagi membuat tugas berikutnya. */
export async function stopRecurrence(user: User, id: number) {
  return updateTask(user, id, { recurrence: null });
}

export async function deleteTask(user: User, id: number): Promise<boolean> {
  const r = await db.delete(tasks).where(and(eq(tasks.id, id), eq(tasks.userId, user.id))).returning({ id: tasks.id });
  return r.length > 0;
}

export async function snoozeTask(user: User, id: number, until: DateTime): Promise<boolean> {
  const t = await getTask(user.id, id);
  if (!t) return false;
  await db.delete(reminders).where(and(eq(reminders.taskId, id), isNull(reminders.sentAt), eq(reminders.kind, "snooze")));
  await db.insert(reminders).values({ taskId: id, remindAt: until.toJSDate(), kind: "snooze" });
  return true;
}

export interface ListFilter {
  from?: Date; // dueAt >= from
  to?: Date; // dueAt < to
  overdue?: boolean; // dueAt < sekarang
  categoryId?: number;
  projectId?: number;
  noDate?: boolean;
  limit?: number;
}

export async function listOpenTasks(userId: number, f: ListFilter = {}): Promise<TaskWithCategory[]> {
  const conds: SQL[] = [eq(tasks.userId, userId), inArray(tasks.status, [...OPEN_STATUSES])];
  if (f.from) conds.push(gte(tasks.dueAt, f.from));
  if (f.to) conds.push(lt(tasks.dueAt, f.to));
  if (f.overdue) conds.push(lt(tasks.dueAt, new Date()));
  if (f.categoryId) conds.push(eq(tasks.categoryId, f.categoryId));
  if (f.projectId) conds.push(eq(tasks.projectId, f.projectId));
  if (f.noDate) conds.push(isNull(tasks.dueAt));
  return db.query.tasks.findMany({
    where: and(...conds),
    with: { category: true },
    orderBy: (t) => [sql`${t.dueAt} asc nulls last`, desc(t.priority), asc(t.id)],
    limit: f.limit ?? 100,
  });
}

export async function listDoneTasks(userId: number, since?: Date, limit = 20): Promise<TaskWithCategory[]> {
  const conds: SQL[] = [eq(tasks.userId, userId), eq(tasks.status, "done"), isNotNull(tasks.completedAt)];
  if (since) conds.push(gte(tasks.completedAt, since));
  return db.query.tasks.findMany({
    where: and(...conds),
    with: { category: true },
    orderBy: (t) => [desc(t.completedAt)],
    limit,
  });
}

/** Semua tugas (kecuali dibatalkan) dengan deadline di [from, to) — untuk kalender dashboard. */
export async function listTasksDueBetween(userId: number, from: Date, to: Date): Promise<TaskWithCategory[]> {
  return db.query.tasks.findMany({
    where: and(eq(tasks.userId, userId), inArray(tasks.status, [...OPEN_STATUSES, "done"]), gte(tasks.dueAt, from), lt(tasks.dueAt, to)),
    with: { category: true },
    orderBy: (t) => [asc(t.dueAt), asc(t.id)],
    limit: 1000,
  });
}
