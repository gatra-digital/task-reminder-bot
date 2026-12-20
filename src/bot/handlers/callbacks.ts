import type { Bot } from "grammy";
import { DateTime } from "luxon";
import { config } from "../../config.js";
import { now, parseHHMM, formatDue } from "../../lib/time.js";
import { setProjectStatus, toggleMilestone } from "../../services/projects.js";
import {
  completeTask,
  deleteTask,
  getTask,
  reopenTask,
  setStatus,
  snoozeTask,
  stopRecurrence,
  updateTask,
} from "../../services/tasks.js";
import { getCategories } from "../../services/users.js";
import { respond, setPending, type BotContext } from "../context.js";
import { afterDate, askDate, showTask } from "../flow.js";
import { esc } from "../format.js";
import { calendar, categoryPicker, confirmDelete, priorityPicker, timePicker } from "../keyboards.js";
import { showProject } from "./projects.js";

export function registerCallbacks(bot: Bot<BotContext>) {
  bot.callbackQuery("noop", (ctx) => ctx.answerCallbackQuery());

  // ---------- Aksi tugas ----------
  bot.callbackQuery(/^t:(\w+):(\d+)$/, async (ctx) => {
    const [, action, idStr] = ctx.match;
    const id = Number(idStr);
    const user = ctx.user;
    const tz = user.timezone;
    const task = await getTask(user.id, id);
    if (!task) {
      await ctx.answerCallbackQuery({ text: "Tugas sudah tidak ada." });
      return;
    }
    switch (action) {
      case "det":
        await ctx.answerCallbackQuery();
        return showTask(ctx, task, true);
      case "done": {
        const r = await completeTask(user, id);
        await ctx.answerCallbackQuery({ text: "Mantap! ✅" });
        let text = `✅ <b>Selesai:</b> ${esc(task.title)}`;
        if (r?.next?.dueAt) text += `\n🔁 Berikutnya: ${formatDue(r.next.dueAt, tz, r.next.allDay)} /d${r.next.id}`;
        return respond(ctx, text);
      }
      case "undo": {
        const t = await reopenTask(user, id);
        await ctx.answerCallbackQuery({ text: "Dibuka lagi" });
        return t && showTask(ctx, t, true);
      }
      case "prog": {
        const t = await setStatus(user, id, task.status === "in_progress" ? "todo" : "in_progress");
        await ctx.answerCallbackQuery({ text: t?.status === "in_progress" ? "Semangat! 🔧" : "Status dikembalikan" });
        const fresh = await getTask(user.id, id);
        return fresh && showTask(ctx, fresh, true);
      }
      case "snz1h": {
        const until = now(tz).plus({ hours: 1 });
        await snoozeTask(user, id, until);
        await ctx.answerCallbackQuery({ text: `Diingatkan lagi jam ${until.toFormat("HH:mm")}` });
        return respond(ctx, `⏰ <b>${esc(task.title)}</b>\nDiingatkan lagi jam ${until.toFormat("HH:mm")}.`);
      }
      case "snzd": {
        const m = parseHHMM(config.reminderMorning) ?? { hour: 8, minute: 0 };
        const until = now(tz).plus({ days: 1 }).set({ ...m, second: 0 });
        await snoozeTask(user, id, until);
        await ctx.answerCallbackQuery({ text: "Diingatkan besok pagi" });
        return respond(ctx, `🌅 <b>${esc(task.title)}</b>\nDiingatkan lagi besok jam ${until.toFormat("HH:mm")}.`);
      }
      case "date":
        await ctx.answerCallbackQuery();
        return askDate(ctx, task, true);
      case "cat":
        await ctx.answerCallbackQuery();
        return respond(ctx, `🏷 Kategori untuk <b>${esc(task.title)}</b>:`, categoryPicker(id, await getCategories(user.id)));
      case "pri":
        await ctx.answerCallbackQuery();
        return respond(ctx, `⚡ Prioritas untuk <b>${esc(task.title)}</b>:\n<i>Tinggi: diingatkan H-7, H-3, H-1, hari-H\nSedang: H-3, H-1, hari-H\nRendah: H-1, hari-H</i>`, priorityPicker(id));
      case "norec": {
        const t = await stopRecurrence(user, id);
        await ctx.answerCallbackQuery({ text: "Tidak berulang lagi" });
        return t && showTask(ctx, t, true);
      }
      case "del":
        await ctx.answerCallbackQuery();
        return respond(ctx, `Hapus tugas <b>${esc(task.title)}</b>?`, confirmDelete(id));
      case "delok":
        await deleteTask(user, id);
        await ctx.answerCallbackQuery({ text: "Dihapus" });
        return respond(ctx, `🗑 <s>${esc(task.title)}</s> dihapus.`);
      default:
        await ctx.answerCallbackQuery();
    }
  });

  // ---------- Pilih tanggal cepat ----------
  bot.callbackQuery(/^d:(\d+):(\w+)$/, async (ctx) => {
    const [, idStr, choice] = ctx.match;
    const id = Number(idStr);
    const user = ctx.user;
    const task = await getTask(user.id, id);
    await ctx.answerCallbackQuery();
    if (!task) return;
    const today = now(user.timezone).startOf("day");
    const map: Record<string, DateTime> = {
      today,
      tmr: today.plus({ days: 1 }),
      lusa: today.plus({ days: 2 }),
      d3: today.plus({ days: 3 }),
      wk: today.startOf("week").plus({ weeks: 1 }),
    };
    if (choice in map) {
      const d = map[choice];
      return respond(ctx, `🕒 Jam berapa? <b>${esc(task.title)}</b>\n📅 ${d.toFormat("cccc, d LLLL yyyy")}`, timePicker(id, d.toFormat("yyyyMMdd")));
    }
    if (choice === "cal") return respond(ctx, `🗓 Pilih tanggal untuk <b>${esc(task.title)}</b>:`, calendar(id, today, today));
    if (choice === "type") {
      setPending(user.id, { type: "date", taskId: id });
      return respond(ctx, `⌨️ Ketik deadline untuk <b>${esc(task.title)}</b>\nContoh: <code>05/01 09:00</code>, <code>jumat jam 2 siang</code>, <code>5 januari 2027</code>\n(ketik <code>batal</code> untuk membatalkan)`);
    }
    if (choice === "none") {
      const t = task.dueAt ? await updateTask(user, id, { due: null }) : task;
      return t && afterDate(ctx, t, true);
    }
  });

  bot.callbackQuery(/^cal:(\d+):(\d{6})$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    const month = DateTime.fromFormat(ctx.match[2], "yyyyMM", { zone: ctx.user.timezone, locale: "id" });
    await ctx.answerCallbackQuery();
    const task = await getTask(ctx.user.id, id);
    if (!task || !month.isValid) return;
    await respond(ctx, `🗓 Pilih tanggal untuk <b>${esc(task.title)}</b>:`, calendar(id, month, now(ctx.user.timezone)));
  });

  bot.callbackQuery(/^cd:(\d+):(\d{8})$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    const d = DateTime.fromFormat(ctx.match[2], "yyyyMMdd", { zone: ctx.user.timezone, locale: "id" });
    await ctx.answerCallbackQuery();
    const task = await getTask(ctx.user.id, id);
    if (!task) return;
    await respond(ctx, `🕒 Jam berapa? <b>${esc(task.title)}</b>\n📅 ${d.toFormat("cccc, d LLLL yyyy")}`, timePicker(id, ctx.match[2]));
  });

  bot.callbackQuery(/^tm:(\d+):(\d{8}):(\w+)$/, async (ctx) => {
    const [, idStr, ymd, choice] = ctx.match;
    const id = Number(idStr);
    const user = ctx.user;
    await ctx.answerCallbackQuery();
    const day = DateTime.fromFormat(ymd, "yyyyMMdd", { zone: user.timezone });
    if (choice === "type") {
      setPending(user.id, { type: "time", taskId: id, ymd });
      return respond(ctx, "⌨️ Ketik jamnya, mis. <code>09:30</code> atau <code>jam 2 siang</code>");
    }
    const due =
      choice === "all"
        ? { date: day, hasTime: false }
        : { date: day.set({ hour: Number(choice.slice(0, 2)), minute: Number(choice.slice(2)) }), hasTime: true };
    const t = await updateTask(user, id, { due });
    if (t) await afterDate(ctx, t, true);
  });

  // Tanggal terdeteksi dari pesan forward
  bot.callbackQuery(/^fw:(\d+):(\d{8}|\d{12})$/, async (ctx) => {
    const [, idStr, code] = ctx.match;
    const user = ctx.user;
    await ctx.answerCallbackQuery();
    const hasTime = code.length === 12;
    const date = DateTime.fromFormat(code, hasTime ? "yyyyMMddHHmm" : "yyyyMMdd", { zone: user.timezone });
    const t = await updateTask(user, Number(idStr), { due: { date, hasTime } });
    if (t) await afterDate(ctx, t, true);
  });

  // ---------- Kategori & prioritas ----------
  bot.callbackQuery(/^c:(\d+):(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    const catId = Number(ctx.match[2]);
    await ctx.answerCallbackQuery();
    const t = await updateTask(ctx.user, id, { categoryId: catId || null });
    if (t) await showTask(ctx, t, true, "✅ <b>Tersimpan</b>\n\n");
  });

  bot.callbackQuery(/^p:(\d+):(low|medium|high)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    await ctx.answerCallbackQuery();
    const t = await updateTask(ctx.user, id, { priority: ctx.match[2] as "low" | "medium" | "high" });
    if (t) await showTask(ctx, t, true);
  });

  // ---------- Proyek ----------
  bot.callbackQuery(/^ms:(\d+)$/, async (ctx) => {
    const m = await toggleMilestone(ctx.user.id, Number(ctx.match[1]));
    await ctx.answerCallbackQuery({ text: m ? (m.isDone ? "Milestone selesai ✅" : "Dibatalkan") : "Tidak ditemukan" });
    if (m) await showProject(ctx, m.projectId, true);
  });

  bot.callbackQuery(/^pr:(det|done|arch|act):(\d+)$/, async (ctx) => {
    const [, action, idStr] = ctx.match;
    const id = Number(idStr);
    if (action !== "det") {
      const status = action === "done" ? "done" : action === "arch" ? "archived" : "active";
      await setProjectStatus(ctx.user.id, id, status);
    }
    await ctx.answerCallbackQuery();
    await showProject(ctx, id, true);
  });
}
