/**
 * Parser tanggal & jam berbahasa Indonesia (tanpa AI, gratis).
 *
 * Contoh yang dipahami:
 *   hari ini, besok, lusa, jumat, senin depan, 3 hari lagi, 2 minggu lagi, +5
 *   05/01, 5/1/2027, 05-01-2027, 2027-01-05, 5 jan, 5 Januari 2027,
 *   Senin, 5 Januari 2027, tgl 25, akhir bulan
 *   ...ditambah jam: 09:00, 9.30, jam 9, pukul 14.00, jam 7 malam
 */
import { DateTime } from "luxon";

export const MONTHS: Record<string, number> = {
  jan: 1, januari: 1, january: 1,
  feb: 2, februari: 2, pebruari: 2, february: 2,
  mar: 3, maret: 3, march: 3,
  apr: 4, april: 4,
  mei: 5, may: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  agu: 8, agt: 8, ags: 8, agus: 8, agustus: 8, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  okt: 10, oktober: 10, oct: 10, october: 10,
  nov: 11, nopember: 11, november: 11,
  des: 12, desember: 12, dec: 12, december: 12,
};

export const WEEKDAYS: Record<string, number> = {
  senin: 1, sen: 1,
  selasa: 2, sel: 2,
  rabu: 3, rab: 3,
  kamis: 4, kam: 4,
  jumat: 5, "jum'at": 5, jum: 5,
  sabtu: 6, sab: 6,
  minggu: 7, ahad: 7, min: 7,
};

const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const WEEKDAY_RE = Object.keys(WEEKDAYS).sort((a, b) => b.length - a.length).join("|");

export interface ParsedDateTime {
  /** Tanggal + jam di zona waktu pengguna */
  date: DateTime;
  hasTime: boolean;
}

interface TimeOfDay {
  hour: number;
  minute: number;
}

function applyPeriod(hour: number, period?: string): number {
  if (!period) return hour;
  if (period === "pagi") return hour === 12 ? 0 : hour;
  if (period === "siang") return hour < 11 ? hour + 12 : hour;
  if (period === "sore" || period === "malam") return hour < 12 ? hour + 12 : hour;
  return hour;
}

/** Cari dan potong bagian jam dari teks. */
export function extractTime(input: string): { time: TimeOfDay | null; rest: string } {
  const patterns: RegExp[] = [
    // 09:00 / 9.30 / pukul 14.00 / jam 7.30 malam
    /(?:\b(?:jam|pukul|pkl\.?)\s*)?\b(\d{1,2})[:.](\d{2})\b(?:\s*(?:wib|wita|wit))?(?:\s*(pagi|siang|sore|malam))?/i,
    // jam 9 / pukul 7 malam / jam 3 sore
    /\b(?:jam|pukul|pkl\.?)\s*(\d{1,2})\b(?:\s*(?:wib|wita|wit))?(?:\s*(pagi|siang|sore|malam))?/i,
    // 7 malam / 3 sore
    /\b(\d{1,2})\s+(pagi|siang|sore|malam)\b/i,
  ];
  for (const [i, re] of patterns.entries()) {
    const m = re.exec(input);
    if (!m) continue;
    let hour: number;
    let minute = 0;
    let period: string | undefined;
    if (i === 0) {
      hour = Number(m[1]);
      minute = Number(m[2]);
      period = m[3]?.toLowerCase();
    } else {
      hour = Number(m[1]);
      period = m[2]?.toLowerCase();
    }
    hour = applyPeriod(hour, period);
    if (hour > 23 || minute > 59) continue;
    const rest = (input.slice(0, m.index) + " " + input.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim();
    return { time: { hour, minute }, rest };
  }
  return { time: null, rest: input.trim() };
}

function nextWeekday(from: DateTime, weekday: number, includeToday: boolean): DateTime {
  let diff = (weekday - from.weekday + 7) % 7;
  if (diff === 0 && !includeToday) diff = 7;
  return from.plus({ days: diff });
}

function normalizeYear(y: number): number {
  return y < 100 ? 2000 + y : y;
}

/** Hanya bagian tanggal (tanpa jam). Mengembalikan awal hari, atau null bila tidak dikenali. */
export function parseDateOnly(raw: string, today: DateTime): DateTime | null {
  let s = raw.toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ").trim();
  s = s.replace(/^(tanggal|tgl\.?|pada)\s+/, "").trim();
  s = s.replace(new RegExp(`^hari\\s+(?=(${WEEKDAY_RE})\\b)`), "").trim();
  const base = today.startOf("day");

  if (s === "" ) return null;
  if (["hari ini", "hr ini", "today", "skrg", "sekarang", "nanti"].includes(s)) return base;
  if (["besok", "bsk", "besuk", "tomorrow"].includes(s)) return base.plus({ days: 1 });
  if (["lusa"].includes(s)) return base.plus({ days: 2 });
  // "minggu depan" = Senin minggu berikutnya (bukan hari Minggu)
  if (["minggu depan", "pekan depan"].includes(s)) return base.startOf("week").plus({ weeks: 1 });
  if (["akhir minggu", "akhir pekan", "weekend"].includes(s)) return nextWeekday(base, 6, true);
  if (["akhir bulan"].includes(s)) return base.endOf("month").startOf("day");
  if (["awal bulan", "awal bulan depan", "bulan depan"].includes(s)) return base.plus({ months: 1 }).startOf("month");

  let m: RegExpExecArray | null;

  // +3  /  3 hari lagi  /  2 minggu lagi  /  1 bulan lagi
  if ((m = /^\+(\d{1,3})$/.exec(s))) return base.plus({ days: Number(m[1]) });
  if ((m = /^(\d{1,3})\s*(hari|hr|minggu|mgg|pekan|bulan|bln)\s*(lagi|kedepan|ke depan)?$/.exec(s))) {
    const n = Number(m[1]);
    const unit = m[2];
    if (unit.startsWith("h")) return base.plus({ days: n });
    if (unit.startsWith("b")) return base.plus({ months: n });
    return base.plus({ weeks: n });
  }

  // senin / jumat depan / [hari] senin
  if ((m = new RegExp(`^(${WEEKDAY_RE})(\\s+(depan|besok))?$`).exec(s))) {
    const wd = WEEKDAYS[m[1]];
    if (m[3]) {
      // "senin depan" = Senin pada minggu berikutnya
      const nextWeekStart = base.startOf("week").plus({ weeks: 1 });
      return nextWeekStart.plus({ days: wd - 1 });
    }
    return nextWeekday(base, wd, true);
  }

  // yyyy-mm-dd
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) {
    const d = DateTime.fromObject({ year: +m[1], month: +m[2], day: +m[3] }, { zone: today.zone });
    return d.isValid ? d : null;
  }

  // dd/mm, dd-mm, dd/mm/yyyy
  if ((m = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/.exec(s))) {
    return buildDate(+m[1], +m[2], m[3] ? normalizeYear(+m[3]) : undefined, base);
  }

  // [senin] 5 januari [2027]
  const textual = new RegExp(`^(?:(?:${WEEKDAY_RE})\\s+)?(\\d{1,2})\\s+(${MONTH_RE})\\.?(?:\\s+(\\d{4}))?$`);
  if ((m = textual.exec(s))) {
    return buildDate(+m[1], MONTHS[m[2]], m[3] ? +m[3] : undefined, base);
  }

  // tgl 25 (sudah dipotong di atas) -> angka saja
  if ((m = /^(\d{1,2})$/.exec(s))) {
    const day = +m[1];
    if (day < 1 || day > 31) return null;
    let d = base.set({ day: Math.min(day, base.daysInMonth ?? 28) });
    if (d < base) {
      const nm = base.plus({ months: 1 });
      d = nm.set({ day: Math.min(day, nm.daysInMonth ?? 28) });
    }
    return d;
  }

  return null;
}

function buildDate(day: number, month: number, year: number | undefined, base: DateTime): DateTime | null {
  const y = year ?? base.year;
  let d = DateTime.fromObject({ year: y, month, day }, { zone: base.zone });
  if (!d.isValid) return null;
  if (year === undefined && d < base) d = d.plus({ years: 1 });
  return d.setLocale(base.locale ?? "id");
}

/**
 * Parse teks tanggal + jam lengkap.
 * - Hanya jam ("jam 15") -> hari ini, atau besok bila jam sudah lewat.
 * - Tanpa jam -> hasTime=false.
 */
export function parseDateTime(raw: string, now: DateTime): ParsedDateTime | null {
  const { time, rest } = extractTime(raw);
  let day: DateTime | null;
  if (rest === "") {
    if (!time) return null;
    day = now.startOf("day");
    const candidate = day.set({ hour: time.hour, minute: time.minute });
    if (candidate <= now) day = day.plus({ days: 1 });
  } else {
    day = parseDateOnly(rest, now);
    if (!day) return null;
  }
  if (time) {
    return { date: day.set({ hour: time.hour, minute: time.minute, second: 0, millisecond: 0 }), hasTime: true };
  }
  return { date: day.startOf("day"), hasTime: false };
}

/**
 * Cari tanggal di dalam teks panjang (mis. undangan yang di-forward).
 * Hanya mencari pola yang jelas: "5 Januari 2027", "05/01/2027", "2027-01-05".
 */
export function findDateInText(text: string, now: DateTime): ParsedDateTime | null {
  const lower = text.toLowerCase();
  const patterns = [
    new RegExp(`\\b(\\d{1,2})\\s+(${MONTH_RE})\\.?\\s+(\\d{4})\\b`),
    /\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/,
    /\b(\d{4})-(\d{2})-(\d{2})\b/,
  ];
  let date: DateTime | null = null;
  let endIdx = 0;
  for (const [i, re] of patterns.entries()) {
    const m = re.exec(lower);
    if (!m) continue;
    if (i === 0) date = DateTime.fromObject({ year: +m[3], month: MONTHS[m[2]], day: +m[1] }, { zone: now.zone });
    else if (i === 1) date = DateTime.fromObject({ year: +m[3], month: +m[2], day: +m[1] }, { zone: now.zone });
    else date = DateTime.fromObject({ year: +m[1], month: +m[2], day: +m[3] }, { zone: now.zone });
    if (date && !date.isValid) {
      date = null;
      continue;
    }
    endIdx = m.index;
    break;
  }
  if (!date) return null;

  // Cari jam setelah posisi tanggal; utamakan "pukul/jam/pkl"
  const after = lower.slice(endIdx);
  const tm =
    /\b(?:pukul|jam|pkl\.?)\s*(\d{1,2})(?:[:.](\d{2}))?/.exec(after) ??
    /\b(?:pukul|jam|pkl\.?)\s*(\d{1,2})(?:[:.](\d{2}))?/.exec(lower);
  if (tm) {
    const hour = Number(tm[1]);
    const minute = tm[2] ? Number(tm[2]) : 0;
    if (hour <= 23 && minute <= 59) {
      return { date: date.set({ hour, minute }), hasTime: true };
    }
  }
  return { date: date.startOf("day"), hasTime: false };
}
