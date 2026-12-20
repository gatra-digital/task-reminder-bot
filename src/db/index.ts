import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { config } from "../config.js";
import * as schema from "./schema.js";

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 5 });
export const db = drizzle(pool, { schema });
export type DB = typeof db;

/** Jalankan migrasi SQL di folder /drizzle saat aplikasi start */
export async function runMigrations(): Promise<void> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // src/db -> ../../drizzle  (juga benar untuk dist/db)
  const migrationsFolder = path.resolve(here, "../../drizzle");
  await migrate(db, { migrationsFolder });
}

export { schema };
