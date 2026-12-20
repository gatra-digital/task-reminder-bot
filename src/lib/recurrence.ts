/**
 * Tugas berulang.
 *
 * Format aturan (disimpan di kolom tasks.recurrence):
 *   daily              setiap hari
 *   weekly:1,3         setiap Senin & Rabu (1 = Senin ... 7 = Minggu)
 *   monthly:5          setiap tanggal 5 (dipotong ke akhir bulan bila bulan lebih pendek)
 *   monthly:last       setiap akhir bulan
 *   yearly:12-31       setiap tahun pada tanggal (MM-dd)
 *
 * Bentuk "longgar" hasil parsing ("weekly", "monthly", "yearly") dinormalkan
 * memakai tanggal deadline pertama lewat normalizeRule().
 */
import { DateTime } from "luxon";
import { WEEKDAYS } from "./dates.js";

const DAY_NAMES = ["", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];

/** Ubah teks Indonesia menjadi aturan. Mengembalikan null bila bukan aturan berulang. */
export function parseRecurrence(raw: string): string | null {
  let s = raw.toLowerCase().replace(/\s+/g, " ").trim();
  s = s.replace(/^(ulang|berulang|repeat)\s*:?\s*/, "");
  s = s.replace(/^(setiap|tiap|tiap-tiap)\s+/, "@");

  if (["harian", "@hari", "daily"].includes(s)) return "daily";
  if (["hari kerja", "@hari kerja", "weekdays"].includes(s)) return "weekly:1,2,3,4,5";
  if (["mingguan", "@minggu", "@pekan", "weekly"].includes(s)) return "weekly";
  if (["bulanan", "@bulan", "monthly"].includes(s)) return "monthly";
  if (["tahunan", "@tahun", "yearly"].includes(s)) return "yearly";
  if (["@akhir bulan", "bulanan akhir", "bulanan akhir bulan"].includes(s)) return "monthly:last";

  let m: RegExpExecArray | null;
  // "@tanggal 5", "@tgl 5", "bulanan tgl 5", "bulanan 5"
  if ((m = /^(?:@|bulanan\s+)(?:tanggal|tgl\.?)?\s*(\d{1,2})$/.exec(s))) {
    const d = Number(m[1]);
    if (d >= 1 && d <= 31) return `monthly:${d}`;
  }
  // "@senin", "@senin, rabu", "@senin dan kamis", "mingguan senin rabu"
  const daysPart = s.startsWith("@") ? s.slice(1) : s.startsWith("mingguan ") ? s.slice(9) : null;
  if (daysPart) {
    const tokens = daysPart.split(/[\s,]+|\bdan\b/).map((t) => t.trim()).filter(Boolean);
    const days = tokens.map((t) => WEEKDAYS[t]).filter((d): d is number => d !== undefined);
    if (days.length > 0 && days.length === tokens.length) {
      return `weekly:${[...new Set(days)].sort().join(",")}`;
    }
  }
  return null;
}

/** Lengkapi aturan longgar berdasarkan deadline pertama. */
export function normalizeRule(rule: string, due: DateTime): string {
  if (rule === "weekly") return `weekly:${due.weekday}`;
  if (rule === "monthly") return due.day === due.daysInMonth ? "monthly:last" : `monthly:${due.day}`;
  if (rule === "yearly") return `yearly:${due.toFormat("MM-dd")}`;
  return rule;
}

/** Kejadian berikutnya yang lebih besar dari `after` (jam & menit dipertahankan). */
function step(rule: string, from: DateTime): DateTime {
  const [kind, arg] = rule.split(":");
  switch (kind) {
    case "daily":
      return from.plus({ days: 1 });
    case "weekly": {
      const days = (arg ?? String(from.weekday)).split(",").map(Number);
      for (let i = 1; i <= 7; i++) {
        const c = from.plus({ days: i });
        if (days.includes(c.weekday)) return c;
      }
      return from.plus({ weeks: 1 });
    }
    case "monthly": {
      const next = from.startOf("month").plus({ months: 1 }).set({ hour: from.hour, minute: from.minute });
      const dim = next.daysInMonth ?? 28;
      const day = !arg || arg === "last" ? (arg === "last" ? dim : from.day) : Math.min(Number(arg), dim);
      return next.set({ day });
    }
    case "yearly": {
      const [mm, dd] = (arg ?? from.toFormat("MM-dd")).split("-").map(Number);
      const next = from.set({ day: 1 }).plus({ years: 1 }).set({ month: mm });
      return next.set({ day: Math.min(dd, next.daysInMonth ?? 28) });
    }
    default:
      throw new Error(`Aturan berulang tidak dikenal: ${rule}`);
  }
}

/**
 * Hitung deadline berikutnya setelah `prevDue`, dan pastikan di masa depan
 * (bila beberapa periode terlewat, langsung lompat ke periode berikutnya yang akan datang).
 */
export function nextOccurrence(rule: string, prevDue: DateTime, now: DateTime): DateTime {
  let next = step(rule, prevDue);
  let guard = 0;
  while (next <= now && guard++ < 1000) next = step(rule, next);
  return next;
}

/** Kejadian pertama untuk tugas berulang yang dibuat tanpa tanggal. */
export function firstOccurrence(rule: string, today: DateTime): DateTime {
  const start = today.startOf("day");
  const [kind, arg] = rule.split(":");
  if (kind === "daily" || !arg) return start;
  if (kind === "weekly") {
    const days = arg.split(",").map(Number);
    for (let i = 0; i < 7; i++) {
      const c = start.plus({ days: i });
      if (days.includes(c.weekday)) return c;
    }
  }
  if (kind === "monthly") {
    const dim = start.daysInMonth ?? 28;
    const day = arg === "last" ? dim : Math.min(Number(arg), dim);
    const c = start.set({ day });
    return c >= start ? c : step(rule, c);
  }
  if (kind === "yearly") {
    const [mm, dd] = arg.split("-").map(Number);
    const c = start.set({ month: mm, day: 1 });
    const cc = c.set({ day: Math.min(dd, c.daysInMonth ?? 28) });
    return cc >= start ? cc : step(rule, cc);
  }
  return start;
}

export function describeRule(rule: string | null | undefined): string {
  if (!rule) return "";
  const [kind, arg] = rule.split(":");
  switch (kind) {
    case "daily":
      return "setiap hari";
    case "weekly":
      if (arg === "1,2,3,4,5") return "setiap hari kerja";
      return arg ? `setiap ${arg.split(",").map((d) => DAY_NAMES[Number(d)]).join(", ")}` : "setiap minggu";
    case "monthly":
      if (arg === "last") return "setiap akhir bulan";
      return arg ? `setiap tanggal ${arg}` : "setiap bulan";
    case "yearly": {
      if (!arg) return "setiap tahun";
      const d = DateTime.fromFormat(arg, "MM-dd", { locale: "id" });
      return `setiap tahun (${d.toFormat("d LLLL")})`;
    }
    default:
      return rule;
  }
}
