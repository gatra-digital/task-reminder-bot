/**
 * Skema database (PostgreSQL + Drizzle ORM).
 *
 * File ini juga bisa di-import oleh dashboard Next.js agar bot dan dashboard
 * selalu memakai definisi tabel yang sama.
 *
 * Semua data terikat ke `user_id` sehingga siap dipakai banyak pengguna.
 * Semua waktu disimpan sebagai timestamptz (UTC); konversi ke zona waktu
 * pengguna dilakukan di aplikasi.
 */
import { relations } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  serial,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const priorityEnum = pgEnum("priority", ["low", "medium", "high"]);
export const taskStatusEnum = pgEnum("task_status", ["todo", "in_progress", "done", "cancelled"]);
export const projectStatusEnum = pgEnum("project_status", ["active", "done", "archived"]);

export type Priority = (typeof priorityEnum.enumValues)[number];
export type TaskStatus = (typeof taskStatusEnum.enumValues)[number];
export type ProjectStatus = (typeof projectStatusEnum.enumValues)[number];

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  telegramId: bigint("telegram_id", { mode: "number" }).notNull().unique(),
  username: varchar("username", { length: 64 }),
  name: varchar("name", { length: 128 }),
  timezone: varchar("timezone", { length: 64 }).notNull().default("Asia/Jakarta"),
  /** Jam ringkasan pagi, format HH:mm */
  dailySummaryTime: varchar("daily_summary_time", { length: 5 }).notNull().default("06:30"),
  /** Hari review mingguan, 1 = Senin ... 7 = Minggu */
  weeklyReviewDay: smallint("weekly_review_day").notNull().default(7),
  weeklyReviewTime: varchar("weekly_review_time", { length: 5 }).notNull().default("19:00"),
  /** Jam tenang: notifikasi ditahan di antara jam ini */
  quietStart: varchar("quiet_start", { length: 5 }).notNull().default("22:00"),
  quietEnd: varchar("quiet_end", { length: 5 }).notNull().default("06:00"),
  /** Tanggal lokal (yyyy-MM-dd) ringkasan terakhir dikirim, mencegah kirim ganda */
  lastDailySummaryOn: varchar("last_daily_summary_on", { length: 10 }),
  lastWeeklyReviewOn: varchar("last_weekly_review_on", { length: 10 }),
  isActive: boolean("is_active").notNull().default(true),
  isAdmin: boolean("is_admin").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const categories = pgTable(
  "categories",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    code: varchar("code", { length: 32 }).notNull(),
    name: varchar("name", { length: 64 }).notNull(),
    emoji: varchar("emoji", { length: 16 }).notNull().default("📌"),
    sortOrder: smallint("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("categories_user_code_idx").on(t.userId, t.code)],
);

export const projects = pgTable(
  "projects",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
    name: varchar("name", { length: 200 }).notNull(),
    client: varchar("client", { length: 200 }),
    description: text("description"),
    /** URL repo (untuk integrasi GitHub/GitLab tahap berikutnya) */
    repoUrl: varchar("repo_url", { length: 300 }),
    dueAt: ts("due_at"),
    status: projectStatusEnum("status").notNull().default("active"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("projects_user_status_idx").on(t.userId, t.status)],
);

export const milestones = pgTable(
  "milestones",
  {
    id: serial("id").primaryKey(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    /** Bobot relatif. Progress = total bobot selesai / total bobot */
    weight: integer("weight").notNull().default(1),
    isDone: boolean("is_done").notNull().default(false),
    doneAt: ts("done_at"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("milestones_project_idx").on(t.projectId)],
);

export const tasks = pgTable(
  "tasks",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
    projectId: integer("project_id").references(() => projects.id, { onDelete: "set null" }),
    title: varchar("title", { length: 300 }).notNull(),
    notes: text("notes"),
    priority: priorityEnum("priority").notNull().default("medium"),
    status: taskStatusEnum("status").notNull().default("todo"),
    dueAt: ts("due_at"),
    /** true = tugas tanpa jam (sepanjang hari); due_at disimpan 23:59 waktu lokal */
    allDay: boolean("all_day").notNull().default(false),
    /** Aturan berulang, mis. daily | weekly:1,3 | monthly:5 | monthly:last | yearly */
    recurrence: varchar("recurrence", { length: 64 }),
    /** id tugas pertama dalam satu seri tugas berulang */
    seriesId: integer("series_id"),
    completedAt: ts("completed_at"),
    /** asal tugas: bot | forward | dashboard */
    source: varchar("source", { length: 16 }).notNull().default("bot"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("tasks_user_status_due_idx").on(t.userId, t.status, t.dueAt),
    index("tasks_project_idx").on(t.projectId),
  ],
);

export const reminders = pgTable(
  "reminders",
  {
    id: serial("id").primaryKey(),
    taskId: integer("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    remindAt: ts("remind_at").notNull(),
    /** H-7 | H-3 | H-1 | H0 | snooze */
    kind: varchar("kind", { length: 16 }).notNull(),
    sentAt: ts("sent_at"),
  },
  (t) => [index("reminders_pending_idx").on(t.sentAt, t.remindAt), index("reminders_task_idx").on(t.taskId)],
);

/** Token sekali pakai untuk login dashboard lewat perintah /dashboard */
export const loginTokens = pgTable("login_tokens", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

// ---------- Relasi (untuk query bertingkat) ----------

export const usersRelations = relations(users, ({ many }) => ({
  tasks: many(tasks),
  projects: many(projects),
  categories: many(categories),
}));

export const categoriesRelations = relations(categories, ({ one }) => ({
  user: one(users, { fields: [categories.userId], references: [users.id] }),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  user: one(users, { fields: [projects.userId], references: [users.id] }),
  category: one(categories, { fields: [projects.categoryId], references: [categories.id] }),
  milestones: many(milestones),
  tasks: many(tasks),
}));

export const milestonesRelations = relations(milestones, ({ one }) => ({
  project: one(projects, { fields: [milestones.projectId], references: [projects.id] }),
}));

export const tasksRelations = relations(tasks, ({ one, many }) => ({
  user: one(users, { fields: [tasks.userId], references: [users.id] }),
  category: one(categories, { fields: [tasks.categoryId], references: [categories.id] }),
  project: one(projects, { fields: [tasks.projectId], references: [projects.id] }),
  reminders: many(reminders),
}));

export const remindersRelations = relations(reminders, ({ one }) => ({
  task: one(tasks, { fields: [reminders.taskId], references: [tasks.id] }),
}));

export type User = typeof users.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Milestone = typeof milestones.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type NewTask = typeof tasks.$inferInsert;
export type Reminder = typeof reminders.$inferSelect;
