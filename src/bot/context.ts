import type { Context } from "grammy";
import type { InlineKeyboard } from "grammy";
import type { User } from "../db/schema.js";

export interface BotContext extends Context {
  user: User;
}

// ---------------- Input yang sedang ditunggu (mode ketik) ----------------

export type Pending =
  | { type: "date"; taskId: number }
  | { type: "time"; taskId: number; ymd: string };

const pending = new Map<number, Pending & { expires: number }>();
const TTL = 10 * 60_000;

export function setPending(userId: number, p: Pending) {
  pending.set(userId, { ...p, expires: Date.now() + TTL });
}

export function takePending(userId: number): Pending | undefined {
  const p = pending.get(userId);
  if (!p) return undefined;
  if (p.expires < Date.now()) {
    pending.delete(userId);
    return undefined;
  }
  return p;
}

export function clearPending(userId: number) {
  pending.delete(userId);
}

// ---------------- Helper kirim pesan ----------------

/** Edit pesan tombol bila dipanggil dari callback, selain itu kirim pesan baru. */
export async function respond(ctx: BotContext, text: string, keyboard?: InlineKeyboard, edit = true): Promise<void> {
  const opts = { parse_mode: "HTML" as const, reply_markup: keyboard, link_preview_options: { is_disabled: true } };
  if (edit && ctx.callbackQuery?.message) {
    try {
      await ctx.editMessageText(text, opts);
      return;
    } catch (err) {
      if (String(err).includes("message is not modified")) return;
      // pesan terlalu lama / tidak bisa diedit -> kirim baru
    }
  }
  await ctx.reply(text, opts);
}

/** Kirim teks panjang, dipecah per baris agar tidak melewati batas 4096 karakter Telegram. */
export async function sendLong(ctx: BotContext, text: string): Promise<void> {
  const LIMIT = 3900;
  const chunks: string[] = [];
  let cur = "";
  for (const line of text.split("\n")) {
    if ((cur + "\n" + line).length > LIMIT) {
      chunks.push(cur);
      cur = line;
    } else {
      cur = cur ? `${cur}\n${line}` : line;
    }
  }
  if (cur) chunks.push(cur);
  for (const c of chunks) {
    await ctx.reply(c, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
  }
}

/** Ambil argumen setelah perintah: "/t@bot halo" -> "halo" */
export function argsOf(ctx: BotContext): string {
  return typeof ctx.match === "string" ? ctx.match.trim() : "";
}
