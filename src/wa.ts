import { db } from "./db";
import { label, notify } from "./notify";
import { approve, enqueue, reject, sync } from "./pipeline";

const help = `ca stats · ca list · ca list all · ca draft N · ca redo N · ca approve N · ca reject N · ca pdf N · ca sync`;
const order = ["review", "review (unverified)", "drafting", "queued", "approved", "new", "rejected"];

function list(all: boolean) {
  const rows = db.query<{ n: number; title: string; status: string; course: string }, []>(
    `select w.rowid n, trim(w.title) title, w.status, coalesce(nullif(c.title, ''), c.name) course from work w join courses c on c.id = w.course
     where c.tracked = 1 and w.status not in ('submitted', 'gone')`).all()
    .filter(r => all || r.status !== "new")
    .sort((a, b) => (order.indexOf(a.status) + 1 || 99) - (order.indexOf(b.status) + 1 || 99) || a.n - b.n);
  return rows.map(r => `${r.n} ${r.title} · ${r.status.startsWith("error") ? "error" : r.status} · ${r.course}`).join("\n") || (all ? "Nothing open." : "Nothing in progress. ca list all shows untouched ones.");
}

function stats() {
  const courses = db.query<{ id: string; name: string; posted: number; done: number; overdue: number }, []>(
    "select id, coalesce(nullif(title, ''), name) name, posted, done, overdue from courses where tracked = 1 and posted is not null order by name").all();
  const left = db.query<{ n: number; title: string; status: string }, [string]>(
    "select rowid n, trim(title) title, status from work where course = ? and status not in ('submitted', 'gone') order by due is null, due");
  return courses.map(c => [`📊 ${c.name}: ${c.done}/${c.posted} done · ${c.posted - c.done} pending${c.overdue ? ` (${c.overdue} overdue)` : ""}`,
    ...left.all(c.id).map(w => `  ${w.n} ${w.title} · ${w.status.startsWith("error") ? "error" : w.status}`)].join("\n")).join("\n\n") || "No tracked courses yet. Run ca sync.";
}

export async function command(text: string) {
  const [verb = "", arg] = text.toLowerCase().split(/\s+/);
  if (verb === "list") return list(arg === "all");
  if (verb === "stats") return stats();
  if (verb === "sync") return `${await sync()} pending`;
  const id = arg && db.query<{ id: string }, [number]>("select id from work where rowid = ?").get(Number(arg))?.id;
  if (!["draft", "redo", "approve", "reject", "pdf"].includes(verb)) return help;
  if (!id) return `No item ${arg ?? ""}. ${help}`;
  const w = label(id)!;
  if (verb === "draft" || verb === "redo") return enqueue(id), `Queued: ${w.title}`;
  if (verb === "reject") return reject(id), `Rejected: ${w.title}`;
  if (verb === "approve") return await approve(id), `Approved: ${w.title}. Submit it with the extension.`;
  if (!w.pdf) return `No PDF yet for ${w.title}.`;
  notify(`${w.course} — ${w.title}`, w.pdf);
  return `Sending ${w.title}…`;
}
