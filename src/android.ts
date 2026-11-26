import { cp, mkdir, readdir, rm } from "fs/promises";
import { cfg } from "./auth";
import type { Item } from "./draft";
import { sh } from "./env";

const tpl = new URL("../runners/android/", import.meta.url).pathname;
const gh = async () => (await Bun.file(`${cfg}/github.json`).json()) as { token: string; repo: string };
const api = async (path: string, init?: RequestInit) => {
  const { token, repo } = await gh();
  return fetch(`https://api.github.com/repos/${repo}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" } });
};

export const module = (i: Item) => `q${i.n.replace(/\W/g, "").toLowerCase()}`;

function files(code: string) {
  const out: Record<string, string> = {};
  for (const part of code.split(/^=== /m).slice(1)) {
    const nl = part.indexOf("\n");
    out[part.slice(0, nl).trim()] = part.slice(nl + 1).replace(/\s+$/, "\n");
  }
  return out;
}

export async function runAndroid(dir: string, items: Item[]) {
  const root = `${dir}/android`, branch = `run/${dir.split("/").pop()}-${Date.now().toString(36)}`;
  await rm(root, { recursive: true, force: true });
  await cp(tpl, root, { recursive: true });
  const gradle = await Bun.file(`${tpl}/module.gradle`).text();
  await rm(`${root}/module.gradle`);
  for (const i of items) {
    const m = module(i), f = files(i.code);
    const deps = (f["build.deps"] ?? "").split("\n").filter(l => /^\s*implementation ['"][\w.:-]+['"]\s*$/.test(l)).join("\n");
    delete f["build.deps"];
    await Bun.write(`${root}/${m}/build.gradle`, gradle.replace("APP_ID", `com.lab.${m}`).replace("EXTRA_DEPS", deps));
    await Bun.write(`${root}/${m}/steps.txt`, i.args);
    for (const [p, body] of Object.entries(f)) if (!p.includes("..")) await Bun.write(`${root}/${m}/src/main/${p}`, body);
  }
  await Bun.write(`${root}/settings.gradle`, `${await Bun.file(`${tpl}/settings.gradle`).text()}include ${items.map(i => `':${module(i)}'`).join(", ")}\n`);
  const { token, repo } = await gh(), git = (...a: string[]) => sh("git", "-C", root, ...a);
  await git("init", "-q", "-b", "main");
  await git("add", "-A");
  await git("-c", "user.name=lab", "-c", "user.email=lab@localhost", "commit", "-qm", branch);
  const sha = (await git("rev-parse", "HEAD")).out.trim();
  const push = await git("push", "-qf", `https://x-access-token:${token}@github.com/${repo}.git`, `HEAD:refs/heads/${branch}`);
  if (push.code) throw new Error(`git push failed: ${push.out.replaceAll(token, "***").slice(0, 300)}`);
  try {
    let run: any;
    for (let t = 0; t < 120 && run?.status !== "completed"; t++) {
      await Bun.sleep(20000);
      run = ((await (await api(`/actions/runs?head_sha=${sha}`)).json()) as any).workflow_runs?.[0];
    }
    if (run?.status !== "completed") throw new Error("android run timed out");
    const art = ((await (await api(`/actions/runs/${run.id}/artifacts`)).json()) as any).artifacts?.find((a: any) => a.name === "result");
    if (!art) throw new Error(`android run ${run.conclusion} without results: ${run.html_url}`);
    const loc = (await api(`/actions/artifacts/${art.id}/zip`, { redirect: "manual" })).headers.get("location")!;
    await Bun.write(`${root}/result.zip`, await (await fetch(loc)).arrayBuffer());
    await sh("unzip", "-qo", `${root}/result.zip`, "-d", `${root}/out`);
  } finally {
    await api(`/git/refs/heads/${branch}`, { method: "DELETE" });
  }
  const got = await readdir(`${root}/out`).catch(() => [] as string[]);
  const build = await Bun.file(`${root}/out/build.txt`).text().catch(() => "");
  const errors = build.split("\n").filter(l => /error:|^e: |FAILURE|What went wrong|> Task .* FAILED/.test(l)).slice(0, 40).join("\n");
  return new Map(await Promise.all(items.map(async i => {
    const m = module(i), log = await Bun.file(`${root}/out/${m}.txt`).text().catch(() => null);
    const shots = got.filter(f => f.startsWith(`${m}-`) && f.endsWith(".png")).sort();
    await rm(`${dir}/${m}`, { recursive: true, force: true });
    await mkdir(`${dir}/${m}`, { recursive: true });
    for (const s of shots) await Bun.write(`${dir}/${m}/${s}`, Bun.file(`${root}/out/${s}`));
    return [i.n, log == null
      ? { out: `build failed:\n${errors || build.slice(-3000)}`, ok: false, shots: [] }
      : { out: log, ok: got.includes(`${m}.ok`), shots: shots.map(s => `${m}/${s}`) }] as const;
  })));
}
