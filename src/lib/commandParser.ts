/**
 * Parser perintah baku untuk menambah / mengubah tugas.
 *
 *   /t Judul ; tanggal [jam] ; kategori ; prioritas ; ulang ...
 *
 * Bagian setelah judul dipisah dengan ";" (atau "|") dan urutannya bebas.
 * Di dalam judul juga boleh ada #kategori dan !prioritas, mis.:
 *   /t Isi LKB #dosen !tinggi ; 05/01 09:00
 */
import type { DateTime } from "luxon";
import type { Priority } from "../db/schema.js";
import { parseDateTime, type ParsedDateTime } from "./dates.js";
import { parseRecurrence } from "./recurrence.js";

export interface CategoryRef {
  id: number;
  code: string;
  name: string;
}

export interface ParsedTaskInput {
  title: string;
  due?: ParsedDateTime;
  categoryId?: number;
  priority?: Priority;
  recurrence?: string;
  projectId?: number;
  notes?: string;
  /** Bagian yang tidak dikenali */
  unknown: string[];
}

const PRIORITY_WORDS: Record<string, Priority> = {
  tinggi: "high", penting: "high", urgent: "high", high: "high", "!!!": "high", "!3": "high",
  sedang: "medium", normal: "medium", medium: "medium", "!!": "medium", "!2": "medium",
  rendah: "low", santai: "low", low: "low", "!": "low", "!1": "low",
};

export function parsePriority(raw: string): Priority | undefined {
  const s = raw.toLowerCase().trim();
  return PRIORITY_WORDS[s] ?? PRIORITY_WORDS[s.replace(/^!/, "")] ?? PRIORITY_WORDS[s.replace(/^prioritas\s+/, "")];
}

function findCategory(raw: string, cats: CategoryRef[]): CategoryRef | undefined {
  const s = raw.toLowerCase().replace(/^#/, "").replace(/^kategori\s+/, "").trim();
  return cats.find((c) => c.code.toLowerCase() === s || c.name.toLowerCase() === s);
}

export function parseTaskInput(text: string, cats: CategoryRef[], now: DateTime): ParsedTaskInput {
  const parts = text.split(/[;|]/).map((p) => p.trim());
  let title = parts.shift() ?? "";
  const result: ParsedTaskInput = { title: "", unknown: [] };

  // Tag di dalam judul: #kategori !prioritas
  title = title
    .replace(/(^|\s)#([\p{L}\p{N}_-]+)/gu, (full, sp, code) => {
      const c = findCategory(code, cats);
      if (c) {
        result.categoryId = c.id;
        return sp;
      }
      return full;
    })
    .replace(/(^|\s)!([\p{L}!0-9]*)(?=\s|$)/gu, (full, sp, word) => {
      const p = parsePriority(`!${word}`);
      if (p) {
        result.priority = p;
        return sp;
      }
      return full;
    })
    .replace(/\s+/g, " ")
    .trim();
  result.title = title;

  for (const part of parts) {
    if (!part) continue;
    const lower = part.toLowerCase();

    if (/^(catatan|note|ket)\s*:/i.test(part)) {
      result.notes = part.replace(/^[^:]+:\s*/, "");
      continue;
    }
    const pm = /^(?:proyek|project|p)\s*:?\s*#?(\d+)$/.exec(lower);
    if (pm) {
      result.projectId = Number(pm[1]);
      continue;
    }
    const pri = parsePriority(lower);
    if (pri) {
      result.priority = pri;
      continue;
    }
    const cat = findCategory(lower, cats);
    if (cat) {
      result.categoryId = cat.id;
      continue;
    }
    const rec = parseRecurrence(lower);
    if (rec) {
      result.recurrence = rec;
      continue;
    }
    const due = parseDateTime(lower, now);
    if (due) {
      result.due = due;
      continue;
    }
    result.unknown.push(part);
  }
  return result;
}
