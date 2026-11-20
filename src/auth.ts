import { OAuth2Client } from "google-auth-library";
import { homedir } from "os";

export const cfg = process.env.CA_HOME ?? `${homedir()}/.config/classroom-agent`;
const scopes = [
  "https://www.googleapis.com/auth/classroom.courses.readonly",
  "https://www.googleapis.com/auth/classroom.coursework.me",
  "https://www.googleapis.com/auth/classroom.rosters.readonly",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/drive.readonly",
];

export async function auth(fresh = false) {
  const { installed: k } = await Bun.file(`${cfg}/client.json`).json();
  const tok = Bun.file(`${cfg}/token.json`);
  const save = (t: object) => Bun.write(tok, JSON.stringify(t), { mode: 0o600 });
  if (!fresh && await tok.exists()) {
    const c = new OAuth2Client(k.client_id, k.client_secret);
    c.setCredentials(await tok.json());
    c.on("tokens", t => save({ ...c.credentials, ...t }));
    return c;
  }
  const { promise, resolve } = Promise.withResolvers<string>();
  const srv = Bun.serve({
    port: Number(process.env.AUTH_PORT ?? 0),
    hostname: "127.0.0.1",
    fetch(req) {
      const code = new URL(req.url).searchParams.get("code");
      if (code) resolve(code);
      return new Response(code ? "Signed in. You can close this tab." : "No code", { status: code ? 200 : 400 });
    },
  });
  const c = new OAuth2Client(k.client_id, k.client_secret, `http://127.0.0.1:${srv.port}`);
  const url = c.generateAuthUrl({ access_type: "offline", prompt: "consent", scope: scopes });
  console.error(`Open: ${url}`);
  try { Bun.spawn(["xdg-open", url], { stdout: "ignore", stderr: "ignore" }); } catch {}
  const { tokens } = await c.getToken(await promise);
  srv.stop();
  c.setCredentials(tokens);
  await save(tokens);
  return c;
}

if (import.meta.main) {
  const old = Bun.file(`${cfg}/token.json`), backup = (await old.exists()) ? await old.text() : null;
  const { classroom } = await import("@googleapis/classroom");
  const { db } = await import("./db");
  const ids = await classroom({ version: "v1", auth: await auth(true) }).courses.list({ studentId: "me", courseStates: ["ACTIVE"] }).then(r => new Set(r.data.courses?.map(c => c.id)));
  const tracked = db.query<{ id: string }, []>("select id from courses where tracked = 1").all();
  if (backup && tracked.some(t => !ids.has(t.id))) {
    await Bun.write(old, backup, { mode: 0o600 });
    console.error("Wrong Google account (tracked courses missing). Old login restored.");
    process.exit(1);
  }
  console.error("Signed in again.");
}
