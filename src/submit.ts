import { classroom } from "@googleapis/classroom";
import type { OAuth2Client } from "google-auth-library";
import { basename } from "path";
import { auth } from "./auth";

export async function upload(c: OAuth2Client, path: string) {
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify({ name: basename(path) })], { type: "application/json" }));
  form.append("file", Bun.file(path), basename(path));
  const { token } = await c.getAccessToken();
  const r = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {
    method: "POST", headers: { authorization: `Bearer ${token}` }, body: form,
  });
  if (!r.ok) throw new Error(`drive upload ${r.status}: ${await r.text()}`);
  return ((await r.json()) as { id: string }).id;
}

export async function submit(courseId: string, courseWorkId: string, pdf: string) {
  const c = await auth();
  const api = classroom({ version: "v1", auth: c });
  const sw = api.courses.courseWork.studentSubmissions;
  const { data } = await sw.list({ courseId, courseWorkId, userId: "me" });
  const s = data.studentSubmissions?.[0];
  if (!s?.id) throw new Error("no submission found");
  if (s.state === "TURNED_IN" || s.state === "RETURNED") return { state: s.state, skipped: true };
  const fileId = await upload(c, pdf);
  await sw.modifyAttachments({ courseId, courseWorkId, id: s.id, requestBody: { addAttachments: [{ driveFile: { id: fileId } }] } });
  await sw.turnIn({ courseId, courseWorkId, id: s.id });
  return { state: "TURNED_IN", fileId };
}

if (import.meta.main) {
  const [courseId, courseWorkId, pdf, yes] = process.argv.slice(2);
  if (yes !== "--yes") throw new Error("usage: submit.ts <courseId> <courseWorkId> <pdf> --yes");
  console.log(await submit(courseId!, courseWorkId!, pdf!).catch(e => ({ error: e.response?.data?.error ?? e.message })));
}
