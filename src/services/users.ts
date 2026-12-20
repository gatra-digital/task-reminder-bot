import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { config } from "../config.js";
import { db } from "../db/index.js";
import { categories, loginTokens, users, type Category, type User } from "../db/schema.js";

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
    // isActive=false dipasang penjadwal saat user memblokir bot. Kalau dia menulis lagi,
    // blokir sudah dibuka -> aktifkan kembali. (Pemanggil sudah memeriksa isAllowed.)
    if (!existing.isActive || existing.username !== (from.username ?? null) || existing.name !== name) {
      const [u] = await db
        .update(users)
        .set({ username: from.username ?? null, name, isActive: true })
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

export async function getUserById(id: number): Promise<User | undefined> {
  return db.query.users.findFirst({ where: and(eq(users.id, id), eq(users.isActive, true)) });
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Token login dashboard sekali pakai (yang disimpan hanya hash-nya). */
export async function createLoginToken(userId: number, ttlMs = 10 * 60_000): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.insert(loginTokens).values({ userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttlMs) });
  return token;
}

/** Tandai token terpakai secara atomik; kembalikan user bila token sah. */
export async function consumeLoginToken(token: string): Promise<User | undefined> {
  const [row] = await db
    .update(loginTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(loginTokens.tokenHash, sha256(token)), isNull(loginTokens.usedAt), gt(loginTokens.expiresAt, new Date())))
    .returning({ userId: loginTokens.userId });
  return row ? getUserById(row.userId) : undefined;
}
