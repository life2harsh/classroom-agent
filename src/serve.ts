import { db } from "./db";
import { approve, enqueue, janitor, list, purge, reject, resume, retry, sync, track } from "./pipeline";
import { build, fields, save } from "./labfile";
import { label, notify } from "./notify";
import { payloads } from "./rpc";
import { command } from "./wa";

const port = Number(process.env.PORT ?? 7878);
const token = process.env.QUEUE_TOKEN ?? "";
const authed = (req: Request) => !token || req.headers.get("authorization") === `Bearer ${token}`;
const guard = (h: (req: Bun.BunRequest<any>) => Response | Promise<Response>) => async (req: Bun.BunRequest<any>) => {
  if (!authed(req)) return new Response("no", { status: 401 });
  try { return await h(req); } catch (e) { return new Response((e as Error).message, { status: 500 }); }
};

const actions: Record<string, (id: string) => unknown> = { draft: enqueue, redo: enqueue, approve, reject };

Bun.serve({
  port, hostname: process.env.HOST ?? "127.0.0.1", idleTimeout: 255,
  routes: {
    "/": Bun.file(new URL("./panel.html", import.meta.url).pathname),
    "/queue": guard(() => {
      const rows = db.query<{ id: string; course: string; name: string; title: string; file: string }, []>(
        "select w.id, w.course, c.name, w.title, w.file from work w join courses c on c.id = w.course where w.status = 'approved' and w.file is not null").all();
      return Response.json(rows.map(r => ({ id: r.id, title: r.title, course: r.name, payloads: payloads(r.course, r.id, r.file) })));
    }),
    "/done": { POST: guard(async req => {
      const { id, ok, err } = (await req.json()) as { id: string; ok: boolean; err?: string };
      db.run("update work set status = ? where id = ?", [ok ? "submitted" : `error: ${err}`, id]);
      const l = label(id);
      if (l) notify(ok ? `✅ Submitted: ${l.title} · ${l.course}` : `❌ Submit failed: ${l.title}\n${err}`);
      if (ok) await purge(id);
      return new Response("ok");
    }) },
    "/api/wa": { POST: guard(async req => new Response(await command(((await req.json()) as { text: string }).text))) },
    "/api/list": guard(() => Response.json(list())),
    "/api/sync": { POST: guard(async () => Response.json({ pending: await sync() })) },
    "/api/track/:id/:on": { POST: guard(req => (track(req.params.id!, req.params.on === "1"), new Response("ok"))) },
    "/api/:action/:id": { POST: guard(async req => {
      const f = actions[req.params.action!];
      if (!f) return new Response("bad action", { status: 400 });
      await f(req.params.id!);
      return new Response("ok");
    }) },
    "/api/course/:id": {
      GET: guard(async req => Response.json(await fields(req.params.id!))),
      POST: guard(async req => (save(req.params.id!, (await req.json()) as Record<string, string>), new Response("ok"))),
    },
    "/api/labfile/:id": { POST: guard(async req => Response.json(await build(req.params.id!))) },
    "/api/labfile/:id/use/:work": { POST: guard(req => {
      const r = db.query<{ labfile: string | null }, [string]>("select labfile from courses where id = ?").get(req.params.id!);
      if (!r?.labfile) return new Response("build the lab file first", { status: 400 });
      db.run("update work set pdf = ?, status = 'review', file = null where id = ? and course = ?", [r.labfile, req.params.work!, req.params.id!]);
      return new Response("ok");
    }) },
    "/labfile/:id": guard(req => {
      const r = db.query<{ labfile: string | null }, [string]>("select labfile from courses where id = ?").get(req.params.id!);
      return r?.labfile ? new Response(Bun.file(r.labfile)) : new Response("none", { status: 404 });
    }),
    "/pdf/:id": guard(req => {
      const r = db.query<{ pdf: string | null }, [string]>("select pdf from work where id = ?").get(req.params.id!);
      return r?.pdf ? new Response(Bun.file(r.pdf)) : new Response("none", { status: 404 });
    }),
  },
});

const tick = () => sync().then(retry).then(janitor).catch(e => console.error("tick", e.message));
tick();
resume();
setInterval(tick, 30 * 60_000);
console.log(`panel + queue on :${port}`);
