import type { Bot } from "grammy";
import { parseDateTime } from "../../lib/dates.js";
import { endOfDayForAllDay, now } from "../../lib/time.js";
import {
  addMilestone,
  computeProgress,
  createProject,
  deleteMilestone,
  getProject,
  listProjects,
  openTasksOf,
} from "../../services/projects.js";
import { getCategories } from "../../services/users.js";
import { argsOf, respond, sendLong, type BotContext } from "../context.js";
import { esc, projectDetail, projectLine } from "../format.js";
import { projectActions } from "../keyboards.js";

export async function showProject(ctx: BotContext, projectId: number, edit: boolean) {
  const p = await getProject(ctx.user.id, projectId);
  if (!p) return void ctx.reply("Proyek tidak ditemukan.");
  const prog = computeProgress(p);
  const text = projectDetail(p, prog, openTasksOf(p), ctx.user.timezone);
  await respond(ctx, text, projectActions(p.id, p.milestones, p.status), edit);
}

export function registerProjectHandlers(bot: Bot<BotContext>) {
  bot.command("proyek", async (ctx) => {
    const tz = ctx.user.timezone;
    const arg = argsOf(ctx).toLowerCase();
    const status = arg === "arsip" ? "archived" : arg === "selesai" ? "done" : "active";
    const list = await listProjects(ctx.user.id, status);
    if (!list.length) {
      return void ctx.reply(
        status === "active"
          ? "Belum ada proyek aktif.\nBuat: <code>/proyek_baru Website Toko ; klien: PT Maju ; 31/01 ; freelance</code>"
          : "Tidak ada proyek.",
        { parse_mode: "HTML" },
      );
    }
    const title = { active: "📁 <b>Proyek aktif</b>", done: "✅ <b>Proyek selesai</b>", archived: "📦 <b>Arsip proyek</b>" }[status];
    const lines = [title, "", ...list.map((p) => projectLine(p, computeProgress(p), tz)), "", "<i>Lainnya: /proyek selesai · /proyek arsip</i>"];
    await sendLong(ctx, lines.join("\n\n").replace(/\n\n\n+/g, "\n\n"));
  });

  // /proyek_baru Nama ; klien: X ; 31/01 ; freelance ; repo: https://...
  bot.command("proyek_baru", async (ctx) => {
    const parts = argsOf(ctx).split(/[;|]/).map((s) => s.trim()).filter(Boolean);
    const name = parts.shift();
    if (!name) {
      return void ctx.reply(
        "Pakai: <code>/proyek_baru Nama ; klien: Nama Klien ; deadline ; kategori ; repo: url</code>\nContoh: <code>/proyek_baru Website Toko ; klien: PT Maju ; 31/01 ; freelance</code>",
        { parse_mode: "HTML" },
      );
    }
    const cats = await getCategories(ctx.user.id);
    let client: string | null = null;
    let repoUrl: string | null = null;
    let dueAt: Date | null = null;
    let categoryId: number | null = cats.find((c) => c.code === "freelance")?.id ?? null;
    for (const part of parts) {
      const lower = part.toLowerCase();
      if (/^(klien|client)\s*:/i.test(part)) client = part.replace(/^[^:]+:\s*/, "");
      else if (/^repo\s*:/i.test(part)) repoUrl = part.replace(/^[^:]+:\s*/, "");
      else if (cats.some((c) => c.code === lower || c.name.toLowerCase() === lower)) categoryId = cats.find((c) => c.code === lower || c.name.toLowerCase() === lower)!.id;
      else {
        const d = parseDateTime(lower, now(ctx.user.timezone));
        if (d) dueAt = endOfDayForAllDay(d.date).toJSDate();
      }
    }
    const p = await createProject(ctx.user.id, { name, client, dueAt, categoryId, repoUrl });
    await ctx.reply(
      [
        `📁 Proyek <b>${esc(p.name)}</b> dibuat (P${p.id}).`,
        "",
        "Langkah berikutnya — tambahkan milestone beserta bobotnya:",
        `<code>/ms ${p.id} Desain database ; 10</code>`,
        `<code>/ms ${p.id} API backend ; 40</code>`,
        `<code>/ms ${p.id} Frontend ; 40</code>`,
        `<code>/ms ${p.id} Deploy ; 10</code>`,
        "",
        `Tugas untuk proyek ini: <code>/t Fix bug login ; besok ; proyek ${p.id}</code>`,
        `Lihat progress: /p${p.id}`,
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });

  bot.hears(/^\/p(\d+)(?:@\w+)?$/, async (ctx) => {
    await showProject(ctx, Number(ctx.match[1]), false);
  });

  // /ms 3 Judul milestone ; 20
  bot.command("ms", async (ctx) => {
    const m = /^P?(\d+)\s+(.+)$/i.exec(argsOf(ctx));
    if (!m) return void ctx.reply("Pakai: <code>/ms &lt;id proyek&gt; Judul ; bobot</code>\nContoh: <code>/ms 3 API backend ; 40</code>", { parse_mode: "HTML" });
    const [title, w] = m[2].split(/[;|]/).map((s) => s.trim());
    const weight = w ? Number(w.replace(/%$/, "")) : 1;
    const ms = await addMilestone(ctx.user.id, Number(m[1]), title, Number.isFinite(weight) ? weight : 1);
    if (!ms) return void ctx.reply("Proyek tidak ditemukan.");
    await showProject(ctx, Number(m[1]), false);
  });

  bot.command("ms_hapus", async (ctx) => {
    const id = Number(argsOf(ctx));
    if (!id) return void ctx.reply("Pakai: <code>/ms_hapus &lt;id milestone&gt;</code>", { parse_mode: "HTML" });
    const ok = await deleteMilestone(ctx.user.id, id);
    await ctx.reply(ok ? "Milestone dihapus." : "Milestone tidak ditemukan.");
  });
}
