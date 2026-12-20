import { createBot, setCommandMenu } from "./bot/index.js";
import { pool, runMigrations } from "./db/index.js";
import { startScheduler } from "./scheduler.js";

async function main() {
  console.log("[app] menjalankan migrasi database...");
  await runMigrations();

  const bot = createBot();
  await bot.init();
  await setCommandMenu(bot).catch((e) => console.warn("[app] gagal set menu perintah:", e));
  const stopScheduler = startScheduler(bot.api);

  const shutdown = async (signal: string) => {
    console.log(`[app] ${signal} diterima, berhenti...`);
    stopScheduler();
    await bot.stop();
    await pool.end();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  console.log(`[app] bot @${bot.botInfo.username} berjalan (long polling)`);
  await bot.start({ drop_pending_updates: false, allowed_updates: ["message", "callback_query"] });
}

main().catch((e) => {
  console.error("[app] fatal:", e);
  process.exit(1);
});
