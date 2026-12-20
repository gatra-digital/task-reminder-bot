import "dotenv/config";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Environment variable ${name} wajib diisi (lihat .env.example)`);
  return v;
}

function parseIds(raw: string | undefined): number[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number)
    .filter((n) => Number.isFinite(n));
}

export const config = {
  /** Getter: dashboard meng-import modul ini tanpa butuh token bot. */
  get botToken() {
    return required("BOT_TOKEN");
  },
  databaseUrl: required("DATABASE_URL"),
  /**
   * ID Telegram yang boleh memakai bot (pisahkan dengan koma).
   * Kosongkan + set OPEN_REGISTRATION=true untuk membuka bot ke semua orang.
   */
  allowedIds: parseIds(process.env.ALLOWED_TELEGRAM_IDS),
  openRegistration: process.env.OPEN_REGISTRATION === "true",
  /** ID Telegram yang otomatis jadi admin */
  adminIds: parseIds(process.env.ADMIN_TELEGRAM_IDS ?? process.env.ALLOWED_TELEGRAM_IDS),
  defaultTimezone: process.env.DEFAULT_TIMEZONE ?? "Asia/Jakarta",
  /** Jam kirim pengingat H-n (pagi hari) */
  reminderMorning: process.env.REMINDER_MORNING ?? "08:00",
  /** URL dashboard, mis. https://tugas.domainanda.com (untuk perintah /dashboard) */
  dashboardUrl: process.env.DASHBOARD_URL?.replace(/\/$/, "") ?? "",
  schedulerIntervalMs: Number(process.env.SCHEDULER_INTERVAL_MS ?? 30_000),
};

export function isAllowed(telegramId: number): boolean {
  if (config.openRegistration) return true;
  return config.allowedIds.includes(telegramId);
}
