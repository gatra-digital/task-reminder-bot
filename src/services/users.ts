import { asc, eq } from "drizzle-orm";
import { config } from "../config.js";
import { db } from "../db/index.js";
import { categories, users, type Category, type User } from "../db/schema.js";

export const DEFAULT_CATEGORIES = [
  { code: "dosen", name: "Dosen", emoji: "🎓", sortOrder: 1 },
  { code: "server", name: "Server", emoji: "🖥️", sortOrder: 2 },
  { code: "freelance", name: "Freelance", emoji: "💻", sortOrder: 3 },
];

export interface TelegramFrom {
  id: number;
  username?: string;
  first_name: string;
  last_name?: string;
}

export async function ensureUser(from: TelegramFrom): Promise<User> {
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ");
  const existing = await db.query.users.findFirst({ where: eq(users.telegramId, from.id) });
  if (existing) {
    if (existing.username !== (from.username ?? null) || existing.name !== name) {
      const [u] = await db
        .update(users)
        .set({ username: from.username ?? null, name })
        .where(eq(users.id, existing.id))
        .returning();
      return u;
    }
    return existing;
  }
  const [created] = await db
    .insert(users)
    .values({
      telegramId: from.id,
      username: from.username ?? null,
      name,
      timezone: config.defaultTimezone,
      isAdmin: config.adminIds.includes(from.id),
    })
    .onConflictDoNothing({ target: users.telegramId })
    .returning();
  // Bila balapan (dua pesan bersamaan), ambil yang sudah ada
  const user = created ?? (await db.query.users.findFirst({ where: eq(users.telegramId, from.id) }))!;
  if (created) {
    await db
      .insert(categories)
      .values(DEFAULT_CATEGORIES.map((c) => ({ ...c, userId: user.id })))
      .onConflictDoNothing();
  }
  return user;
}

export async function getCategories(userId: number): Promise<Category[]> {
  return db.query.categories.findMany({
    where: eq(categories.userId, userId),
    orderBy: [asc(categories.sortOrder), asc(categories.id)],
  });
}

export async function updateUser(userId: number, patch: Partial<User>): Promise<User> {
  const [u] = await db.update(users).set(patch).where(eq(users.id, userId)).returning();
  return u;
}
