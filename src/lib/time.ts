import { DateTime } from "luxon";

export const LOCALE = "id";

export function now(tz: string): DateTime {
  return DateTime.now().setZone(tz).setLocale(LOCALE);
}

/** "2027-01-05" -> awal hari itu di zona tz (invalid bila format salah). */
export function fromLocalDate(isoDate: string, tz: string): DateTime {
  return DateTime.fromISO(isoDate, { zone: tz }).setLocale(LOCALE);
}

export function toLocal(date: Date, tz: string): DateTime {
  return DateTime.fromJSDate(date).setZone(tz).setLocale(LOCALE);
}

/** "06:30" -> { hour: 6, minute: 30 } */
export function parseHHMM(s: string): { hour: number; minute: number } | null {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(s.trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

export function hhmm(h: number, m: number): string {
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Menit sejak tengah malam dari "HH:mm" */
function minutesOf(s: string): number {
  const p = parseHHMM(s);
  return p ? p.hour * 60 + p.minute : 0;
}

/** Apakah waktu lokal berada di dalam jam tenang (mendukung rentang lewat tengah malam). */
export function inQuietHours(local: DateTime, quietStart: string, quietEnd: string): boolean {
  const start = minutesOf(quietStart);
  const end = minutesOf(quietEnd);
  if (start === end) return false;
  const cur = local.hour * 60 + local.minute;
  return start < end ? cur >= start && cur < end : cur >= start || cur < end;
}

/** Simpan tugas tanpa jam sebagai 23:59 di hari tersebut */
export function endOfDayForAllDay(local: DateTime): DateTime {
  return local.set({ hour: 23, minute: 59, second: 0, millisecond: 0 });
}

/** Format tanggal untuk ditampilkan: "Sen, 05 Jan 2027 09:00" atau "Sen, 05 Jan 2027" */
export function formatDue(date: Date, tz: string, allDay: boolean): string {
  const d = toLocal(date, tz);
  const n = now(tz);
  const sameYear = d.year === n.year;
  const base = d.toFormat(sameYear ? "ccc, dd LLL" : "ccc, dd LLL yyyy");
  return allDay ? base : `${base} ${d.toFormat("HH:mm")}`;
}

/** Label relatif singkat: "hari ini", "besok", "3 hari lagi", "telat 2 hari" */
export function relativeDay(date: Date, tz: string, allDay: boolean): string {
  const d = toLocal(date, tz).startOf("day");
  const today = now(tz).startOf("day");
  const diff = Math.round(d.diff(today, "days").days);
  if (diff === 0) {
    if (!allDay && date.getTime() < Date.now()) return "lewat jam";
    return "hari ini";
  }
  if (diff === 1) return "besok";
  if (diff === 2) return "lusa";
  if (diff > 2) return `${diff} hari lagi`;
  return `telat ${-diff} hari`;
}

export function isValidZone(tz: string): boolean {
  return DateTime.now().setZone(tz).isValid;
}
