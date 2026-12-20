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

const judge = `You grade lab programs as a tiebreaker. Only use LLM judgment when deterministic checks (compilation, exit codes, expected output) cannot establish correctness.
For each item, compare the question, the code, and the actual output.
Fail an item if the code skips anything the question explicitly asks for, the output is wrong or implausible
(overflowed numbers, garbage, missing lines), or it does not demonstrate what was asked. Otherwise pass it.
Do not recompute counts, sums or other arithmetic yourself; only flag numbers that are impossible (negative IDs, overflow, NaN).
Flag only clear problems, not style. Keep reasons to one short sentence naming the exact problem.`;

async function check(res: Result[], passed: Set<string>) {
  const flags = new Map<string, string>();

  for (const r of res) {
    if (passed.has(r.n)) continue;

    if (!r.ok) {
      flags.set(r.n, `failed to compile or run:\n${r.out.slice(0, 1500)}`);
      continue;
    }

    const deterministic = checkDeterministic(r);
    if (!deterministic.ok) {
      flags.set(r.n, deterministic.reason);
      continue;
    }

    passed.add(r.n);
  }

  const ran = res.filter(r => r.ok && passed.has(r.n));
  if (ran.length) {
    const v = await gemini<{ items: { n: string; pass: boolean; reason: string }[] }>([{ role: "user", parts: [{ text:
      ran.map(r => `## ${r.n}\n${r.question}\n--- code\n${r.code}\n--- output\n${r.out.slice(0, 3000)}`).join("\n\n") }] }], verdicts, judge);
    for (const x of v.items) {
      if (!x.pass) {
        passed.delete(x.n);
        flags.set(x.n, x.reason);
      }
    }
  }

  return flags;
}

export function checkDeterministic(r: Result): { ok: boolean; reason: string } {
  const out = r.out.trim();
  const code = r.code;

  if (r.lang === "c") {
    if (out.includes("division by zero")) return { ok: true, reason: "" };

    if (/sum:/i.test(code) || /difference:/i.test(code)) {
      const hasSum = /sum:/i.test(out);
      const hasDiff = /difference:/i.test(out);
      const hasProd = /product:/i.test(out);
      if (!hasSum || !hasDiff || !hasProd) {
        return { ok: false, reason: "missing expected output lines (sum/difference/product/quotient)" };
      }
      return { ok: true, reason: "" };
    }

    if (/fahrenheit/i.test(code) || /celsius/i.test(code)) {
      if (/^[-+]?\d+(\.\d+)?$/.test(out)) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected a numeric temperature output" };
    }

    if (/reverse/i.test(code)) {
      if (out.length > 0) return { ok: true, reason: "" };
      return { ok: false, reason: "no output produced" };
    }

    if (/triangle/i.test(code) || /\*/.test(code)) {
      if (out.includes("*")) return { ok: true, reason: "" };
      return { ok: false, reason: "expected asterisk output" };
    }

    if (/palindrome/i.test(code)) {
      if (out.includes("Palindrome") || out.includes("Not a palindrome")) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected palindrome verdict" };
    }

    if (/calc/i.test(code)) {
      if (/^[-+]?\d+(\.\d+)?$/.test(out) || out.includes("Error:")) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected numeric result or error" };
    }

    if (/stats/i.test(code) || /average/i.test(code)) {
      const hasCount = /count:/i.test(out);
      const hasSum = /sum:/i.test(out);
      const hasAvg = /average:/i.test(out) || /avg:/i.test(out);
      if (!hasCount || !hasSum || !hasAvg) {
        return { ok: false, reason: "missing expected statistics output (count/sum/average)" };
      }
      return { ok: true, reason: "" };
    }
  }

  if (r.lang === "python") {
    if (/server|http|port/i.test(code)) {
      if (out.length > 0) return { ok: true, reason: "" };
      return { ok: false, reason: "service produced no output" };
    }

    if (/quadratic/i.test(code) || /root/i.test(code)) {
      if (out.includes("Root") || out.includes("root") || out.includes("Error:")) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected root output" };
    }

    if (/statistic|mean|median|std|deviation/i.test(code)) {
      const hasMean = /mean/i.test(out);
      const hasMedian = /median/i.test(out);
      if (!hasMean || !hasMedian) {
        return { ok: false, reason: "missing expected statistics output (mean/median)" };
      }
      return { ok: true, reason: "" };
    }

    if (/prime/i.test(code)) {
      const lines = out.split("\n").filter(l => l.trim());
      if (lines.length > 0 && lines.every(l => /^\d+$/.test(l.trim()))) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected prime numbers, one per line" };
    }

    if (/fibonacci/i.test(code)) {
      if (/^\d+$/m.test(out)) return { ok: true, reason: "" };
      return { ok: false, reason: "expected Fibonacci numbers" };
    }

    if (/factorial/i.test(code)) {
      if (/^\d+$/.test(out.trim()) || out.includes("Error:")) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected factorial result" };
    }

    if (/\bsort\b/i.test(code)) {
      if (out.length > 0) return { ok: true, reason: "" };
      return { ok: false, reason: "expected sorted output" };
    }

    if (/balanced/i.test(code)) {
      if (out.includes("Balanced") || out.includes("Not balanced")) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected balanced/not balanced verdict" };
    }

    if (/wordcount|word.count/i.test(code)) {
      if (out.includes(":") || out.includes("count")) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected word count output" };
    }

    if (/csv/i.test(code)) {
      if (/^\d+(\.\d+)?$/.test(out.trim()) || out.includes("Error:")) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected numeric sum output" };
    }
  }

  if (r.lang === "tcl") {
    if (/filecheck|file.exists/i.test(code)) {
      if (out.includes("File exists") || out.includes("File not found") || out.includes("Error:")) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected file existence verdict" };
    }

    if (/calculator/i.test(code)) {
      if (/^[-+]?\d+(\.\d+)?$/.test(out) || out.includes("Error:")) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected numeric result or error" };
    }

    if (/listdir|list.dir/i.test(code)) {
      if (out.length > 0 || out.includes("Error:")) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected directory listing" };
    }

    if (/\bwc\b/i.test(code) || /count/i.test(code)) {
      if (/line|word|char/i.test(out) || /^\d+/.test(out)) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected line/word/character counts" };
    }

    if (/evenodd|even.odd/i.test(code)) {
      if (out.includes("Even") || out.includes("Odd") || out.includes("Error:")) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected even/odd verdict" };
    }

    if (/\bcat\b/i.test(code)) {
      if (out.length > 0 || out.includes("Error:")) {
        return { ok: true, reason: "" };
      }
      return { ok: false, reason: "expected file content output" };
    }
  }

  if (r.lang === "nodered") {
    if (out.includes("Started flows")) return { ok: true, reason: "" };
    return { ok: false, reason: "Node-RED flow did not start" };
  }

  return { ok: true, reason: "" };
}

if (import.meta.main) {
  const r = await solve(process.argv[2]!);
  for (const i of r.items) console.log(`== ${i.n} ${i.file} ${i.ok ? "OK" : "FAIL"}${i.flag ? ` FLAG: ${i.flag}` : ""}`);
  console.error(`${r.lang}: ${r.items.filter(i => i.ok).length}/${r.items.length} ok`);
}
