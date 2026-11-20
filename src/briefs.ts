import { classroom, type classroom_v1 } from "@googleapis/classroom";
import type { OAuth2Client } from "google-auth-library";
import { mkdir } from "fs/promises";
import { auth, cfg } from "./auth";

const exportAs: Record<string, [string, string]> = {
  "application/vnd.google-apps.document": ["application/pdf", "pdf"],
  "application/vnd.google-apps.presentation": ["application/pdf", "pdf"],
  "application/vnd.google-apps.spreadsheet": ["text/csv", "csv"],
};

async function drive(c: OAuth2Client, id: string, dir: string) {
  const base = `https://www.googleapis.com/drive/v3/files/${id}`;
  const { data: m } = await c.request<{ name: string; mimeType: string }>({ url: `${base}?fields=name,mimeType` });
  const ex = exportAs[m.mimeType];
  const url = ex ? `${base}/export?mimeType=${encodeURIComponent(ex[0])}` : `${base}?alt=media`;
  const { data } = await c.request<ArrayBuffer>({ url, responseType: "arraybuffer" });
  const path = `${dir}/${m.name.replace(/[/\\]/g, "_")}${ex ? `.${ex[1]}` : ""}`;
  await Bun.write(path, data);
  return path;
}

export async function brief(c: OAuth2Client, w: classroom_v1.Schema$CourseWork) {
  const dir = `${cfg}/briefs/${w.id}`;
  await mkdir(dir, { recursive: true });
  const files: string[] = [], links: string[] = [];
  for (const m of w.materials ?? []) {
    if (m.driveFile?.driveFile?.id) files.push(await drive(c, m.driveFile.driveFile.id, dir).catch(e => `ERR ${m.driveFile!.driveFile!.title}: ${e.message}`));
    else if (m.link?.url) links.push(m.link.url);
    else if (m.youtubeVideo?.alternateLink) links.push(m.youtubeVideo.alternateLink);
    else if (m.form?.formUrl) links.push(m.form.formUrl);
  }
  const text = [w.title, w.description, ...links].filter(Boolean).join("\n\n");
  await Bun.write(`${dir}/brief.txt`, text);
  return { dir, text, files };
}

if (import.meta.main) {
  const c = await auth();
  const api = classroom({ version: "v1", auth: c });
  const name = process.argv[2] ?? "Lab Operating System";
  const { data } = await api.courses.list({ studentId: "me", courseStates: ["ACTIVE"] });
  const course = data.courses?.find(x => x.name?.includes(name));
  if (!course) throw new Error(`no course matching ${name}`);
  const { data: cw } = await api.courses.courseWork.list({ courseId: course.id! });
  for (const w of cw.courseWork ?? []) {
    const b = await brief(c, w);
    console.log(`== ${w.title}\n${b.text.slice(0, 300)}\nfiles: ${b.files.join(", ") || "-"}\n`);
  }
}
