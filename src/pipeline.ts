import { classroom } from "@googleapis/classroom";
import { rm } from "fs/promises";
import { auth, cfg } from "./auth";
import { brief } from "./briefs";
import { db } from "./db";
import { sh } from "./env";
import { label, notify } from "./notify";
import { pdf } from "./pdf";
import { solve } from "./run";
import { statusForModel } from "./model-eval";
import { upload } from "./submit";
import { pending } from "./tracker";

const api = async () => { const c = await auth(); return { c, api: classroom({ version: "v1", auth: c }) }; };
const set = (id: string, status: string, extra: Record<string, string | null> = {}) =>
  db.run(`update work set status = ?${Object.keys(extra).map(k => `, ${k} = ?`).join("")} where id = ?`, [status, ...Object.values(extra), id]);

export async function sync() {
  const { rows, stats } = await pending((await api()).api), fresh: string[] = [];
  const seeded = !!db.query("select 1 from work limit 1").get();
  db.transaction(() => {
    for (const s of stats) db.run(`insert into courses (id, name, posted, done, overdue) values (?, ?, ?, ?, ?)
      on conflict(id) do update set posted = excluded.posted, done = excluded.done, overdue = excluded.overdue`, [s.id, s.name, s.posted, s.done, s.overdue]);
    for (const r of rows) {
      if (seeded && !db.query("select 1 from work where id = ?").get(r.id!)) fresh.push(r.id!);
      db.run("insert or ignore into courses (id, name) values (?, ?)", [r.courseId!, r.course!]);
      const due = r.due ? `${r.due.year}-${String(r.due.month).padStart(2, "0")}-${String(r.due.day).padStart(2, "0")}` : null;
      db.run(`insert into work (id, course, sub, title, due, late, link) values (?, ?, ?, ?, ?, ?, ?)
        on conflict(id) do update set status = case when status in ('submitted', 'gone') then 'new' else status end, title = excluded.title, due = excluded.due, late = excluded.late, link = excluded.link`,
        [r.id!, r.courseId!, r.subId!, r.title!, due, +r.late, r.link!]);
    }
    const open = new Set(rows.map(r => r.id));
    for (const { id } of db.query<{ id: string }, []>("select id from work where status not in ('submitted', 'gone')").all())
      if (!open.has(id)) set(id, "gone");
  })();
  const tracked = fresh.map(label).filter(w => w && db.query("select 1 from work w join courses c on c.id = w.course where w.rowid = ? and c.tracked = 1").get(w.n));
  if (tracked.length) notify(`🆕 New assignment${tracked.length > 1 ? "s" : ""}\n${tracked.map(w => `${w!.n} ${w!.title} · ${w!.course}`).join("\n")}\nca draft N to start`);
  return rows.length;
}

const limit = Number(process.env.CONCURRENCY ?? 3), waiting: string[] = [];
let busy = 0;
const pump = () => {
  while (busy < limit && waiting.length) { busy++; draft(waiting.shift()!).finally(() => (busy--, pump())); }
};
export const enqueue = (id: string) => {
  if (waiting.includes(id)) return;
  set(id, "queued");
  waiting.push(id);
  pump();
};
export const resume = () =>
  db.query<{ id: string }, []>("select id from work where status in ('queued', 'drafting') order by due is null, due").all().forEach(r => enqueue(r.id));

export const retry = () =>
  db.query<{ id: string }, []>("select id from work where status like 'error: gemini 429%' or status like 'error: gemini 5%' or status like 'error: %timed out%'").all().forEach(r => enqueue(r.id));

async function draft(id: string) {
  const w = db.query<{ course: string; name: string; title: string }, [string]>(
    "select w.course, c.name, w.title from work w join courses c on c.id = w.course where w.id = ?").get(id);
  if (!w) return;
  set(id, "drafting");
  try {
    const { c, api: a } = await api();
    await brief(c, (await a.courses.courseWork.get({ courseId: w.course, id })).data);
    const r = await solve(id);
    const out = await pdf(id, w.name, w.title);
    const ok = r.items.every(i => i.ok && !i.flag), shots = r.items.reduce((n, i) => n + (i.shots?.length ?? 0), 0), l = label(id)!;
    set(id, statusForModel("gemini", "gemini", ok), { pdf: out, lang: r.lang, file: null });
    notify(`📚 ${l.course} — ${l.title}\n${ok ? "✓ ready for review" : "⚠ ready for review, some answers unverified"}: ${r.items.filter(i => i.ok).length}/${r.items.length} ran${shots ? `, ${shots} screenshots` : ""}\nca approve ${l.n} · ca redo ${l.n}`, out);
  } catch (e) {
    const msg = (e as Error).message.slice(0, 200), l = label(id)!;
    set(id, `error: ${msg}`);
    if (!/gemini (429|5\d\d)|timed out/.test(msg)) notify(`❌ ${l.course} — ${l.title} failed: ${msg}\nca redo ${l.n}`);
  }
}

export async function approve(id: string) {
  const w = db.query<{ pdf: string | null }, [string]>("select pdf from work where id = ?").get(id);
  if (!w?.pdf) throw new Error("no pdf");
  set(id, "approved", { file: await upload((await api()).c, w.pdf) });
}

export const reject = (id: string) => set(id, "rejected");
export const track = (id: string, on: boolean) => db.run("update courses set tracked = ? where id = ?", [+on, id]);

export const list = () => ({
  courses: db.query("select id, name, tracked, posted, done, overdue from courses order by name").all(),
  work: db.query(`select w.id, c.name course, w.title, w.due, w.late, w.status, w.lang, w.pdf is not null hasPdf, w.link
    from work w join courses c on c.id = w.course where c.tracked = 1 and w.status != 'gone' order by w.due is null, w.due`).all(),
});

export const purge = (id: string) =>
  Promise.all(["runs", "briefs"].map(d => rm(`${cfg}/${d}/${id}`, { recursive: true, force: true })));

export async function janitor() {
  if (busy) return;
  const ids = (await sh("docker", "ps", "-aq", "--filter", "label=classroom-agent")).out.split(/\s+/).filter(Boolean);
  if (ids.length) await sh("docker", "rm", "-f", "-v", ...ids);
  await sh("docker", "network", "prune", "-f", "--filter", "label=classroom-agent");
  for (const { id } of db.query<{ id: string }, []>("select id from work where status in ('submitted', 'gone', 'rejected')").all()) await purge(id);
}
