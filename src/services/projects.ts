import { and, asc, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { categories, milestones, projects, type Category, type Milestone, type Project, type ProjectStatus, type Task } from "../db/schema.js";

export type ProjectFull = Project & { milestones: Milestone[]; tasks: Task[]; category: Category | null };

export interface ProgressInfo {
  percent: number;
  basis: "milestone" | "task" | "none";
  done: number;
  total: number;
}

/**
 * Progress proyek:
 * - Bila ada milestone: total bobot milestone selesai / total bobot.
 * - Bila belum ada milestone: jumlah tugas selesai / total tugas (tanpa yang dibatalkan).
 */
export function computeProgress(p: { milestones: Milestone[]; tasks: Task[] }): ProgressInfo {
  if (p.milestones.length > 0) {
    const total = p.milestones.reduce((s, m) => s + Math.max(m.weight, 0), 0);
    const done = p.milestones.filter((m) => m.isDone).reduce((s, m) => s + Math.max(m.weight, 0), 0);
    return {
      percent: total > 0 ? Math.round((done / total) * 100) : 0,
      basis: "milestone",
      done: p.milestones.filter((m) => m.isDone).length,
      total: p.milestones.length,
    };
  }
  const relevant = p.tasks.filter((t) => t.status !== "cancelled");
  if (relevant.length === 0) return { percent: 0, basis: "none", done: 0, total: 0 };
  const done = relevant.filter((t) => t.status === "done").length;
  return { percent: Math.round((done / relevant.length) * 100), basis: "task", done, total: relevant.length };
}

export async function createProject(
  userId: number,
  input: { name: string; client?: string | null; dueAt?: Date | null; categoryId?: number | null; repoUrl?: string | null },
): Promise<Project> {
  let categoryId: number | null = null;
  if (input.categoryId) {
    const c = await db.query.categories.findFirst({ where: and(eq(categories.id, input.categoryId), eq(categories.userId, userId)) });
    categoryId = c?.id ?? null;
  }
  const [p] = await db
    .insert(projects)
    .values({
      userId,
      name: input.name.slice(0, 200),
      client: input.client ?? null,
      dueAt: input.dueAt ?? null,
      categoryId,
      repoUrl: input.repoUrl ?? null,
    })
    .returning();
  return p;
}

export async function listProjects(userId: number, status: ProjectStatus = "active"): Promise<ProjectFull[]> {
  return db.query.projects.findMany({
    where: and(eq(projects.userId, userId), eq(projects.status, status)),
    with: {
      milestones: { orderBy: (m) => [asc(m.sortOrder), asc(m.id)] },
      tasks: true,
      category: true,
    },
    orderBy: (p) => [asc(p.dueAt), asc(p.id)],
  });
}

export async function getProject(userId: number, id: number): Promise<ProjectFull | undefined> {
  return db.query.projects.findFirst({
    where: and(eq(projects.id, id), eq(projects.userId, userId)),
    with: {
      milestones: { orderBy: (m) => [asc(m.sortOrder), asc(m.id)] },
      tasks: true,
      category: true,
    },
  });
}

export async function setProjectStatus(userId: number, id: number, status: ProjectStatus) {
  const [p] = await db
    .update(projects)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(projects.id, id), eq(projects.userId, userId)))
    .returning();
  return p;
}

export async function addMilestone(userId: number, projectId: number, title: string, weight = 1): Promise<Milestone | undefined> {
  const p = await getProject(userId, projectId);
  if (!p) return undefined;
  const sortOrder = p.milestones.reduce((m, x) => Math.max(m, x.sortOrder), 0) + 1;
  const [m] = await db
    .insert(milestones)
    .values({ projectId, title: title.slice(0, 200), weight: Math.max(1, Math.round(weight)), sortOrder })
    .returning();
  return m;
}

async function ownedMilestone(userId: number, milestoneId: number) {
  const rows = await db
    .select({ m: milestones })
    .from(milestones)
    .innerJoin(projects, eq(projects.id, milestones.projectId))
    .where(and(eq(milestones.id, milestoneId), eq(projects.userId, userId)));
  return rows[0]?.m;
}

export async function toggleMilestone(userId: number, milestoneId: number): Promise<Milestone | undefined> {
  const m = await ownedMilestone(userId, milestoneId);
  if (!m) return undefined;
  const isDone = !m.isDone;
  const [u] = await db
    .update(milestones)
    .set({ isDone, doneAt: isDone ? new Date() : null })
    .where(eq(milestones.id, milestoneId))
    .returning();
  return u;
}

export async function deleteMilestone(userId: number, milestoneId: number): Promise<boolean> {
  const m = await ownedMilestone(userId, milestoneId);
  if (!m) return false;
  await db.delete(milestones).where(eq(milestones.id, milestoneId));
  return true;
}

/** Hanya tugas yang masih terbuka, untuk ditampilkan di detail proyek */
export function openTasksOf(p: ProjectFull): Task[] {
  return p.tasks.filter((t) => t.status === "todo" || t.status === "in_progress");
}

