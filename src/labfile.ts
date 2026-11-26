import { classroom, type classroom_v1 } from "@googleapis/classroom";
import { PDFDocument, PageSizes } from "pdf-lib";
import { existsSync } from "fs";
import { mkdir, rm } from "fs/promises";
import { auth, cfg } from "./auth";
import { db } from "./db";
import { profile } from "./draft";
import { sh, typst as compile } from "./env";

const cols = ["title", "code", "teachers", "program", "term"] as const;
type Fields = Record<(typeof cols)[number], string>;
for (const c of [...cols, "labfile"]) if (!db.query("select 1 from pragma_table_info('courses') where name = ?").get(c)) db.run(`alter table courses add column ${c} text`);

const office: Record<string, string> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "document", "application/msword": "document",
  "application/vnd.oasis.opendocument.text": "document", "text/plain": "document", "application/rtf": "document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "presentation", "application/vnd.ms-powerpoint": "presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "spreadsheet", "application/vnd.ms-excel": "spreadsheet",
};
const acronym = (profile.institute ?? "").split(",")[0]!.split(/\s+/).filter(w => /^[A-Z]/.test(w)).map(w => w[0]).join("").toLowerCase();
const person = (n: string) => n.split(/\s+/).filter(w => !/\d/.test(w) && w.toLowerCase() !== acronym).map(w => w.length > 1 ? w[0]!.toUpperCase() + w.slice(1).toLowerCase() : w.toUpperCase()).join(" ");
const teachersOf = (id: string) => auth().then(c => classroom({ version: "v1", auth: c }).courses.teachers.list({ courseId: id }))
  .then(r => r.data.teachers?.map(t => person(t.profile?.name?.fullName ?? "")).filter(Boolean).join("\n") ?? "", () => "");
const official = (n: string) => n.replace(/_/g, " ").replace(/\b(Practical|B\d+(-B\d+)?|B\d+B\d+|ODD\d{4}|(ODD|EVEN)\s?\d{4}(-\d+)?|Odd)\b/gi, " ").replace(/\(\s*\)/g, "").replace(/\s+/g, " ").trim();

export async function fields(id: string) {
  const row = db.query<Fields & { name: string; labfile: string | null }, [string]>(`select name, labfile, ${cols.join(", ")} from courses where id = ?`).get(id);
  if (!row) throw new Error("no course");
  if (row.title == null) {
    const api = classroom({ version: "v1", auth: await auth() });
    const { data: c } = await api.courses.get({ id });
    const teachers = await teachersOf(id);
    const code = [c.name, c.section, c.descriptionHeading, c.description, c.room].join(" ").match(/\b\d{2}B\d{2}[A-Z]{2,3}\d{3}\b|\b\d{2}[A-Z]{2}\d{3}\b/)?.[0] ?? "";
    save(id, { title: official(row.name), code, teachers, program: profile.program ?? "", term: profile.term ?? "" });
    return { ...row, title: official(row.name), code, teachers, program: profile.program ?? "", term: profile.term ?? "" };
  }
  if (!row.teachers) {
    const teachers = await teachersOf(id);
    if (teachers) db.run("update courses set teachers = ? where id = ?", [teachers, id]);
    return { ...row, teachers };
  }
  return row;
}

export const save = (id: string, f: Partial<Fields>) =>
  db.run(`update courses set ${cols.map(c => `${c} = ?`).join(", ")} where id = ?`, [...cols.map(c => f[c] ?? ""), id]);

async function drive(token: string, id: string, path = "", init?: RequestInit) {
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } });
  if (!r.ok) throw new Error(`drive ${r.status}`);
  return r;
}

async function asPdf(token: string, id: string, dir: string): Promise<Uint8Array | null> {
  const { mimeType: m, name } = await (await drive(token, id, "?fields=mimeType,name")).json() as { mimeType: string; name: string };
  const bytes = async (p: string) => new Uint8Array(await (await drive(token, id, p)).arrayBuffer());
  if (m === "application/pdf") return bytes("?alt=media");
  if (m.startsWith("application/vnd.google-apps.")) return bytes("/export?mimeType=application/pdf");
  if (m === "image/png" || m === "image/jpeg") {
    const doc = await PDFDocument.create(), img = await (m === "image/png" ? doc.embedPng : doc.embedJpg).call(doc, await bytes("?alt=media"));
    const [w, h] = PageSizes.A4, s = Math.min((w - 60) / img.width, (h - 60) / img.height);
    doc.addPage(PageSizes.A4).drawImage(img, { x: (w - img.width * s) / 2, y: h - 30 - img.height * s, width: img.width * s, height: img.height * s });
    return doc.save();
  }
  if (/zip/.test(m) || name.endsWith(".zip")) return (await zipPdf(dir, name, await bytes("?alt=media")))?.save() ?? null;
  if (!office[m]) return null;
  const copy = await (await drive(token, id, "/copy?fields=id", { method: "POST", body: JSON.stringify({ name, mimeType: `application/vnd.google-apps.${office[m]}` }) })).json() as { id: string };
  try { return new Uint8Array(await (await drive(token, copy.id, "/export?mimeType=application/pdf")).arrayBuffer()); }
  finally { await drive(token, copy.id, "", { method: "DELETE" }).catch(() => {}); }
}

const tpl = `#let m = json("cover.json")
#set page(paper: "a4", margin: (x: 2.5cm, y: 2.2cm))
#set text(font: ("Liberation Serif", "Libertinus Serif"), size: 12pt)
#show regex("\\\\b\\\\d+(st|nd|rd|th)\\\\b"): it => { let s = it.text; let n = s.position(regex("[a-z]")); [#s.slice(0, n)#super(s.slice(n))] }
#align(center)[
  #text(20pt, weight: "bold", m.institute)
  #v(2pt)
  #text(13pt, upper(m.department))
  #v(1.4cm)
  #text(20pt, weight: "bold")[Student Lab File]
  #v(1cm)
  #if m.logo != none { image(m.logo, width: 5.2cm) }
]
#v(1fr)
#if m.teachers.len() > 0 [*Submitted to:* #pad(left: 1.2cm, m.teachers.join(linebreak())) #v(0.6cm)]
#pad(left: 1.2cm)[*Submitted By:* #pad(left: 1.2cm)[Enrolment No.: #m.roll \\ Name: #m.name \\ Batch: #m.batch]]
#v(0.6cm)
#pad(left: 2.4cm)[*Course Name:* #m.title]
#v(0.6cm)
#align(center)[
  #if m.code != "" [*Course Code:* #m.code \\ ]
  #if m.program != "" [*Program:* #m.program \\ ]
  #m.term
]
#v(1fr)
#pagebreak()
#align(center, text(16pt, weight: "bold")[Index])
#v(8pt)
#table(columns: (auto, 1fr, auto), stroke: 0.5pt, inset: 7pt, align: (center, left, center),
  [*S.No.*], [*Assignment*], [*Page*],
  ..m.index.enumerate().map(((i, e)) => ([#(i + 1)], e.title, [#e.page])).flatten())
`;

const codeTpl = (name: string) => `#let d = json("${name}.json")
#set page(paper: "a4", margin: 2cm, numbering: "1")
#set text(size: 10pt)
#show raw.where(block: true): set text(size: 8pt)
#show raw.where(block: true): set block(fill: luma(245), inset: 8pt, radius: 3pt, width: 100%)
#text(13pt, weight: "bold", d.name)
#for f in d.files [ #v(6pt) *#f.path* #raw(f.code, lang: f.lang, block: true) ]
`;
const src = /\.(java|kt|xml|py|c|cpp|h|js|ts|html|css|tcl|sh|gradle|sql|php)$/i;
const junk = /(^|\/)(build|\.gradle|\.idea|\.git|node_modules|__MACOSX|test|androidTest|gradle)\/|res\/(mipmap|drawable|xml)[^/]*\/|gradlew|local\.properties/;

async function zipPdf(dir: string, name: string, bytes: Uint8Array) {
  const tag = `zip${Date.now().toString(36)}`, root = `${dir}/${tag}`;
  await Bun.write(`${root}.zip`, bytes);
  await sh("unzip", "-qo", `${root}.zip`, "-d", root);
  const files: { path: string; code: string; lang: string }[] = [];
  let budget = 3000;
  for (const path of [...new Bun.Glob("**/*").scanSync({ cwd: root, dot: false })].sort()) {
    if (!src.test(path) || junk.test(path) || budget <= 0) continue;
    const lines = (await Bun.file(`${root}/${path}`).text()).split("\n").slice(0, Math.min(400, budget));
    budget -= lines.length;
    files.push({ path, code: lines.join("\n"), lang: path.split(".").pop()! });
  }
  await rm(root, { recursive: true, force: true });
  await rm(`${root}.zip`, { force: true });
  if (!files.length) return null;
  const doc = await typst(dir, tag, codeTpl(tag), { name, files });
  await Promise.all(["json", "typ", "pdf"].map(e => rm(`${root}.${e}`, { force: true })));
  return doc;
}

const cover = (dir: string, data: object) => typst(dir, "cover", tpl, data);

async function typst(dir: string, name: string, source: string, data: object) {
  await Bun.write(`${dir}/${name}.json`, JSON.stringify(data));
  await Bun.write(`${dir}/${name}.typ`, source);
  await compile(dir, `${name}.typ`, `${name}.pdf`);
  return PDFDocument.load(await Bun.file(`${dir}/${name}.pdf`).bytes());
}

export async function build(id: string) {
  const f = await fields(id), c = await auth(), { token } = await c.getAccessToken(), dir = `${cfg}/labfiles/${id}`;
  await mkdir(dir, { recursive: true });
  const api = classroom({ version: "v1", auth: c });
  const list = async <T>(get: (t?: string) => Promise<any>, key: string) => {
    const out: T[] = [];
    for (let t: string | undefined, first = true; first || t; first = false) { const { data } = await get(t); out.push(...(data[key] ?? [])); t = data.nextPageToken ?? undefined; }
    return out;
  };
  const [work, subs] = await Promise.all([
    list<classroom_v1.Schema$CourseWork>(t => api.courses.courseWork.list({ courseId: id, pageToken: t }), "courseWork"),
    list<classroom_v1.Schema$StudentSubmission>(t => api.courses.courseWork.studentSubmissions.list({ courseId: id, courseWorkId: "-", userId: "me", pageToken: t }), "studentSubmissions"),
  ]);
  work.sort((a, b) => a.creationTime!.localeCompare(b.creationTime!));
  const sections: { title: string; docs: PDFDocument[] }[] = [], missing: string[] = [], skipped: string[] = [];
  for (const w of work) {
    const s = subs.find(s => s.courseWorkId === w.id), docs: PDFDocument[] = [];
    for (const a of s?.assignmentSubmission?.attachments ?? []) {
      if (!a.driveFile?.id) { skipped.push(`${w.title}: ${a.link?.url ?? "non-Drive attachment"}`); continue; }
      const b = await asPdf(token!, a.driveFile.id, dir).catch(() => null);
      b ? docs.push(await PDFDocument.load(b, { ignoreEncryption: true })) : skipped.push(`${w.title}: ${a.driveFile.title}`);
    }
    const local = db.query<{ pdf: string | null }, [string]>("select pdf from work where id = ? and status in ('review', 'review (unverified)', 'approved')").get(w.id!)?.pdf;
    if (!docs.length && local && !local.includes("/labfiles/") && existsSync(local)) docs.push(await PDFDocument.load(await Bun.file(local).bytes()));
    docs.length ? sections.push({ title: w.title!.trim(), docs }) : missing.push(w.title!.trim());
  }
  if (existsSync(`${cfg}/logo.png`)) await Bun.write(`${dir}/logo.png`, Bun.file(`${cfg}/logo.png`));
  const data = (start: number) => {
    let p = start + 1;
    return { ...profile, ...f, name: profile.name, logo: existsSync(`${dir}/logo.png`) ? "logo.png" : null, teachers: f.teachers.split("\n").map(t => t.trim()).filter(Boolean),
      index: sections.map(s => { const e = { title: s.title, page: p }; p += s.docs.reduce((n, d) => n + d.getPageCount(), 0); return e; }) };
  };
  let head = await cover(dir, data(2));
  if (head.getPageCount() !== 2) head = await cover(dir, data(head.getPageCount()));
  const out = await PDFDocument.create();
  for (const d of [head, ...sections.flatMap(s => s.docs)]) (await out.copyPages(d, d.getPageIndices())).forEach(p => out.addPage(p));
  const pdf = `${dir}/${f.title.replace(/[^\w-]+/g, "_")}_Lab_File_${profile.roll}.pdf`;
  await Bun.write(pdf, await out.save());
  db.run("update courses set labfile = ? where id = ?", [pdf, id]);
  return { pdf, pages: out.getPageCount(), included: sections.length, missing, skipped };
}

if (import.meta.main) console.log(await build(process.argv[2]!));
