import { mkdir, readdir, rm } from "fs/promises";
import { cfg } from "./auth";
import { draft, gemini, type Draft, type Item } from "./draft";
import { down, up, type Env } from "./env";
import { runAndroid } from "./android";
import { runFlow } from "./nodered";
import { strip } from "./strip";

const runners: Record<string, { image: string; cmd: (i: Item) => string }> = {
  c: { image: "gcc:14", cmd: i => `gcc -pthread -o p ${i.file} -lm -lrt && timeout 5 ./p ${i.args}` },
  cpp: { image: "gcc:14", cmd: i => `g++ -pthread -o p ${i.file} && timeout 5 ./p ${i.args}` },
  python: { image: "classroom-agent/python:1", cmd: i => `timeout 20 python ${i.file} ${i.args}` },
  shell: { image: "gcc:14", cmd: i => `timeout 5 bash ${i.file} ${i.args}` },
  tcl: { image: "classroom-agent/ns2:1", cmd: i => `timeout 60 ns ${i.file} ${i.args}` },
};

export type Result = Item & { out: string; ok: boolean; flag?: string; shots?: string[] };

const canRun = (lang: string) => lang === "nodered" || lang === "android" || !!runners[lang];

export async function exec(dir: string, i: Item, env: Env): Promise<Result> {
  const r = runners[i.lang];
  if (!canRun(i.lang)) return { ...i, out: `no runner for ${i.lang}`, ok: false };
  const sub = `q${i.n.replace(/\W/g, "")}`, q = `${dir}/${sub}`;
  await rm(q, { recursive: true, force: true });
  await mkdir(q, { recursive: true });
  if (!r) {
    const f = await runFlow(q, i.file.endsWith(".json") ? i.file : `${i.file}.json`, i.code, env);
    return { ...i, ...f, shots: f.shots.map(s => `${sub}/${s}`) };
  }
  i = { ...i, code: strip(i.code, i.lang) };
  await Bun.write(`${q}/${i.file}`, i.code);
  const p = Bun.spawn(["docker", "run", "--rm", "-i", "--label", "classroom-agent", "--network", env.net, "--memory", "256m", "--pids-limit", "128", "--cpus", "1",
    "-u", `${process.getuid!()}`, "-e", "HOME=/tmp", "-v", `${q}:/w`, "-w", "/w", r.image, "bash", "-c", `${r.cmd(i)} 2>&1`], { stdin: new Blob([i.stdin]) });
  const out = (await new Response(p.stdout).text()).slice(0, 8000);
  const shots = (await readdir(q)).filter(f => f.endsWith(".png")).sort().map(f => `${sub}/${f}`);
  return { ...i, out, ok: (await p.exited) === 0, shots };
}

export async function execAll(dir: string, items: Item[], env: Env) {
  const apps = items.filter(i => i.lang === "android");
  const built = apps.length ? await runAndroid(dir, apps).catch(e => new Map(apps.map(i => [i.n, { out: (e as Error).message, ok: false, shots: [] as string[] }]))) : new Map();
  const out: Result[] = [];
  for (const i of items) out.push(built.has(i.n) ? { ...i, ...built.get(i.n)! } : await exec(dir, i, env));
  return out;
}

export async function solve(id: string) {
  const dir = `${cfg}/briefs/${id}`, work = `${cfg}/runs/${id}`;
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  const d: Draft = await draft(dir);
  const env = await up(d.items);
  const res: Result[] = [];
  let flags = new Map<string, string>();
  try {
    res.push(...await execAll(work, d.items, env));
    const passed = new Set<string>();
    for (let t = 0; ; t++) {
      flags = await check(res.filter(r => !passed.has(r.n)), passed);
      const bad = res.filter(r => flags.has(r.n) && canRun(r.lang));
      if (!bad.length || t === 2) break;
      const fix = await gemini([{ role: "user", parts: [{ text:
        `Fix these programs. Return only the fixed items.\n${bad.map(b => `## ${b.n} ${b.lang} ${b.file}\n${b.question}\n${b.code}\n--- output\n${b.out}\n--- problem\n${flags.get(b.n)}`).join("\n\n")}` }] }]);
      for (const f of await execAll(work, fix.items.filter(f => res.some(r => r.n === f.n)), env)) res[res.findIndex(r => r.n === f.n)] = f;
    }
  } finally {
    await down(env);
  }
  const items = res.map(r => ({ ...r, flag: flags.get(r.n) }));
  await Bun.write(`${work}/result.json`, JSON.stringify({ lang: d.lang, items }, null, 1));
  return { lang: d.lang, items };
}

const verdicts = {
  type: "object",
  properties: { items: { type: "array", items: { type: "object",
    properties: { n: { type: "string" }, pass: { type: "boolean" }, reason: { type: "string" } },
    required: ["n", "pass", "reason"] } } },
  required: ["items"],
};

const judge = `You grade lab programs. For each item, compare the question, the code and the actual output.
Fail an item if the code skips anything the question explicitly asks for, the output is wrong or implausible
(overflowed numbers, garbage, missing lines), or it does not demonstrate what was asked. Otherwise pass it.
Do not recompute counts, sums or other arithmetic yourself; only flag numbers that are impossible (negative IDs, overflow, NaN).
Flag only clear problems, not style. Keep reasons to one short sentence naming the exact problem.`;

async function check(res: Result[], passed: Set<string>) {
  const flags = new Map(res.filter(r => !r.ok).map(r => [r.n, `failed to compile or run:\n${r.out.slice(0, 1500)}`]));
  const ran = res.filter(r => r.ok);
  if (!ran.length) return flags;
  const v = await gemini<{ items: { n: string; pass: boolean; reason: string }[] }>([{ role: "user", parts: [{ text:
    ran.map(r => `## ${r.n}\n${r.question}\n--- code\n${r.code}\n--- output\n${r.out.slice(0, 3000)}`).join("\n\n") }] }], verdicts, judge);
  for (const x of v.items) x.pass ? passed.add(x.n) : flags.set(x.n, x.reason);

  return flags;
}

if (import.meta.main) {
  const r = await solve(process.argv[2]!);
  for (const i of r.items) console.log(`== ${i.n} ${i.file} ${i.ok ? "OK" : "FAIL"}${i.flag ? ` FLAG: ${i.flag}` : ""}`);
  console.error(`${r.lang}: ${r.items.filter(i => i.ok).length}/${r.items.length} ok`);
}
