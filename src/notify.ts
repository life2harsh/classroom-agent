import { existsSync } from "fs";
import { basename } from "path";
import { db } from "./db";

export async function notify(text: string, pdf?: string | null) {
  const url = process.env.WA_NOTIFY_URL;
  if (!url) return;
  const file = pdf && existsSync(pdf) ? { pdf: Buffer.from(await Bun.file(pdf).arrayBuffer()).toString("base64"), name: basename(pdf) } : {};
  await fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${process.env.WA_NOTIFY_TOKEN ?? ""}` }, body: JSON.stringify({ text, ...file }) })
    .then(r => r.ok || console.error("wa notify", r.status), e => console.error("wa notify", e.message));
}

export const label = (id: string) => db.query<{ n: number; title: string; course: string; pdf: string | null; status: string }, [string]>(
  "select w.rowid n, trim(w.title) title, coalesce(nullif(c.title, ''), c.name) course, w.pdf, w.status from work w join courses c on c.id = w.course where w.id = ?").get(id);
