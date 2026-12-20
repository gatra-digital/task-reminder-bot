/**
 * Rencana pengingat bertingkat berdasarkan prioritas.
 *   tinggi : H-7, H-3, H-1, hari-H
 *   sedang : H-3, H-1, hari-H
 *   rendah : H-1, hari-H
 *
 * H-n dikirim pagi hari (REMINDER_MORNING, default 08:00) n hari sebelum deadline.
 * Hari-H: tugas berjam -> 1 jam sebelum jamnya; tugas sepanjang hari -> pagi hari itu.
 */
import { DateTime } from "luxon";
import type { Priority } from "../db/schema.js";
import { parseHHMM } from "./time.js";

export const OFFSETS: Record<Priority, number[]> = {
  high: [7, 3, 1, 0],
  medium: [3, 1, 0],
  low: [1, 0],
};

export interface PlannedReminder {
  remindAt: Date;
  kind: string;
}

export function planReminders(opts: {
  due: DateTime; // sudah di zona waktu pengguna
  allDay: boolean;
  priority: Priority;
  now: DateTime;
  morning: string; // "08:00"
}): PlannedReminder[] {
  const { due, allDay, priority, now } = opts;
  const morning = parseHHMM(opts.morning) ?? { hour: 8, minute: 0 };
  const out: PlannedReminder[] = [];

  for (const n of OFFSETS[priority]) {
    let at: DateTime;
    if (n === 0) {
      at = allDay ? due.startOf("day").set(morning) : due.minus({ hours: 1 });
    } else {
      at = due.startOf("day").minus({ days: n }).set(morning);
    }
    if (at > now && at < due) out.push({ remindAt: at.toJSDate(), kind: n === 0 ? "H0" : `H-${n}` });
  }

  // Deadline sangat dekat dan semua jadwal sudah lewat -> satu pengingat 15 menit sebelumnya
  if (out.length === 0 && due > now) {
    const at = due.minus({ minutes: 15 });
    if (at > now) out.push({ remindAt: at.toJSDate(), kind: "H0" });
  }

  // Buang duplikat waktu
  const seen = new Set<number>();
  return out.filter((r) => {
    const k = r.remindAt.getTime();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
