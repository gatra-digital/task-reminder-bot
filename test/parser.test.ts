import assert from "node:assert/strict";
import { test } from "node:test";
import { DateTime } from "luxon";
import { parseDateTime, findDateInText } from "../src/lib/dates.js";
import { parseRecurrence, normalizeRule, nextOccurrence, firstOccurrence } from "../src/lib/recurrence.js";
import { parseTaskInput } from "../src/lib/commandParser.js";
import { planReminders } from "../src/lib/reminderPlan.js";
import { inQuietHours } from "../src/lib/time.js";

const TZ = "Asia/Jakarta";
// Minggu, 20 Des 2026 18:00 WIB
const NOW = DateTime.fromObject({ year: 2026, month: 12, day: 20, hour: 18 }, { zone: TZ });
const fmt = (s: string) => {
  const r = parseDateTime(s, NOW);
  if (!r) return null;
  return r.hasTime ? r.date.toFormat("yyyy-MM-dd HH:mm") : r.date.toFormat("yyyy-MM-dd");
};

test("tanggal relatif", () => {
  assert.equal(fmt("hari ini"), "2026-12-20");
  assert.equal(fmt("besok"), "2026-12-21");
  assert.equal(fmt("lusa"), "2026-12-22");
  assert.equal(fmt("3 hari lagi"), "2026-12-23");
  assert.equal(fmt("2 minggu lagi"), "2027-01-03");
  assert.equal(fmt("+5"), "2026-12-25");
  assert.equal(fmt("akhir bulan"), "2026-12-31");
});

test("nama hari", () => {
  assert.equal(fmt("jumat"), "2026-12-25");
  assert.equal(fmt("minggu"), "2026-12-20"); // hari ini Minggu
  // Minggu adalah akhir pekan ISO, jadi "senin depan" = besok
  assert.equal(fmt("senin depan"), "2026-12-21");
  assert.equal(fmt("hari rabu"), "2026-12-23");
  const wed = DateTime.fromObject({ year: 2026, month: 12, day: 23, hour: 10 }, { zone: TZ });
  assert.equal(parseDateTime("jumat", wed)!.date.toFormat("yyyy-MM-dd"), "2026-12-25");
  assert.equal(parseDateTime("jumat depan", wed)!.date.toFormat("yyyy-MM-dd"), "2027-01-01");
  assert.equal(fmt("minggu depan"), "2026-12-21");
});

test("tanggal angka & teks", () => {
  assert.equal(fmt("05/01"), "2027-01-05"); // sudah lewat tahun ini -> tahun depan
  assert.equal(fmt("25/12"), "2026-12-25");
  assert.equal(fmt("5-1-2027"), "2027-01-05");
  assert.equal(fmt("2027-03-10"), "2027-03-10");
  assert.equal(fmt("5 jan"), "2027-01-05");
  assert.equal(fmt("Senin, 5 Januari 2027"), "2027-01-05");
  assert.equal(fmt("tgl 25"), "2026-12-25");
  assert.equal(fmt("tgl 5"), "2027-01-05");
  assert.equal(fmt("31/02"), null);
  assert.equal(fmt("asal"), null);
});

test("jam", () => {
  assert.equal(fmt("besok 09:00"), "2026-12-21 09:00");
  assert.equal(fmt("besok jam 9"), "2026-12-21 09:00");
  assert.equal(fmt("jumat pukul 14.30"), "2026-12-25 14:30");
  assert.equal(fmt("05/01 jam 7 malam"), "2027-01-05 19:00");
  assert.equal(fmt("jam 20"), "2026-12-20 20:00"); // belum lewat -> hari ini
  assert.equal(fmt("jam 9"), "2026-12-21 09:00"); // sudah lewat -> besok
  assert.equal(fmt("3 sore"), "2026-12-21 15:00");
});

test("tanggal dari teks undangan", () => {
  const text = `Kepada Yth. Bapak/Ibu Dosen\nMengundang rapat koordinasi pada:\nHari/Tanggal: Rabu, 7 Januari 2027\nWaktu: Pukul 09.00 WIB - selesai\nTempat: Ruang Senat`;
  const r = findDateInText(text, NOW)!;
  assert.equal(r.date.toFormat("yyyy-MM-dd HH:mm"), "2027-01-07 09:00");
  assert.equal(r.hasTime, true);
  assert.equal(findDateInText("Halo apa kabar", NOW), null);
});

test("aturan berulang", () => {
  assert.equal(parseRecurrence("bulanan"), "monthly");
  assert.equal(parseRecurrence("tiap tanggal 5"), "monthly:5");
  assert.equal(parseRecurrence("ulang bulanan tgl 25"), "monthly:25");
  assert.equal(parseRecurrence("setiap senin dan kamis"), "weekly:1,4");
  assert.equal(parseRecurrence("tiap akhir bulan"), "monthly:last");
  assert.equal(parseRecurrence("hari kerja"), "weekly:1,2,3,4,5");
  assert.equal(parseRecurrence("setiap hari"), "daily");
  assert.equal(parseRecurrence("besok"), null);

  const due = DateTime.fromObject({ year: 2027, month: 1, day: 31, hour: 9 }, { zone: TZ });
  assert.equal(normalizeRule("monthly", due), "monthly:last");
  const n1 = nextOccurrence("monthly:31", due, NOW);
  assert.equal(n1.toFormat("yyyy-MM-dd HH:mm"), "2027-02-28 09:00");
  const n2 = nextOccurrence("monthly:31", n1, NOW);
  assert.equal(n2.toFormat("yyyy-MM-dd"), "2027-03-31"); // tidak "bergeser" ke tgl 28

  // Terlambat beberapa bulan -> lompat ke periode yang akan datang
  const old = DateTime.fromObject({ year: 2026, month: 9, day: 5, hour: 9 }, { zone: TZ });
  assert.equal(nextOccurrence("monthly:5", old, NOW).toFormat("yyyy-MM-dd"), "2027-01-05");

  const wk = DateTime.fromObject({ year: 2026, month: 12, day: 21, hour: 8 }, { zone: TZ }); // Senin
  assert.equal(nextOccurrence("weekly:1,4", wk, NOW).toFormat("yyyy-MM-dd"), "2026-12-24");
  assert.equal(firstOccurrence("monthly:5", NOW).toFormat("yyyy-MM-dd"), "2027-01-05");
  assert.equal(firstOccurrence("weekly:3", NOW).toFormat("yyyy-MM-dd"), "2026-12-23");
});

test("perintah /t", () => {
  const cats = [
    { id: 1, code: "dosen", name: "Dosen" },
    { id: 2, code: "server", name: "Server" },
    { id: 3, code: "freelance", name: "Freelance" },
  ];
  const r = parseTaskInput("Isi LKB ; 05/01 09:00 ; dosen ; tinggi ; bulanan", cats, NOW);
  assert.equal(r.title, "Isi LKB");
  assert.equal(r.categoryId, 1);
  assert.equal(r.priority, "high");
  assert.equal(r.recurrence, "monthly");
  assert.equal(r.due?.date.toFormat("yyyy-MM-dd HH:mm"), "2027-01-05 09:00");
  assert.deepEqual(r.unknown, []);

  const r2 = parseTaskInput("Deploy API klien A #freelance !tinggi | jumat", cats, NOW);
  assert.equal(r2.title, "Deploy API klien A");
  assert.equal(r2.categoryId, 3);
  assert.equal(r2.priority, "high");
  assert.equal(r2.due?.date.toFormat("yyyy-MM-dd"), "2026-12-25");

  const r3 = parseTaskInput("Perpanjang SSL ; besok ; proyek 4 ; catatan: domain utama ; xyz", cats, NOW);
  assert.equal(r3.projectId, 4);
  assert.equal(r3.notes, "domain utama");
  assert.deepEqual(r3.unknown, ["xyz"]);
});

test("rencana pengingat", () => {
  const due = DateTime.fromObject({ year: 2027, month: 1, day: 5, hour: 9 }, { zone: TZ });
  const kinds = (p: "high" | "medium" | "low", allDay = false) =>
    planReminders({ due, allDay, priority: p, now: NOW, morning: "08:00" }).map(
      (r) => `${r.kind}@${DateTime.fromJSDate(r.remindAt).setZone(TZ).toFormat("MM-dd HH:mm")}`,
    );
  assert.deepEqual(kinds("high"), ["H-7@12-29 08:00", "H-3@01-02 08:00", "H-1@01-04 08:00", "H0@01-05 08:00"]);
  assert.deepEqual(kinds("low"), ["H-1@01-04 08:00", "H0@01-05 08:00"]);

  // Deadline 40 menit lagi -> hanya pengingat 15 menit sebelumnya
  const soon = NOW.plus({ minutes: 40 });
  const r = planReminders({ due: soon, allDay: false, priority: "high", now: NOW, morning: "08:00" });
  assert.equal(r.length, 1);
  assert.equal(DateTime.fromJSDate(r[0].remindAt).setZone(TZ).toFormat("HH:mm"), "18:25");
});

test("jam tenang", () => {
  const at = (h: number, m = 0) => NOW.set({ hour: h, minute: m });
  assert.equal(inQuietHours(at(23), "22:00", "06:00"), true);
  assert.equal(inQuietHours(at(5, 59), "22:00", "06:00"), true);
  assert.equal(inQuietHours(at(6), "22:00", "06:00"), false);
  assert.equal(inQuietHours(at(13), "12:00", "13:00"), false);
  assert.equal(inQuietHours(at(12, 30), "12:00", "13:00"), true);
});
