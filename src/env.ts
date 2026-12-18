import { existsSync } from "fs";
import { cfg } from "./auth";
import type { Item } from "./draft";

export const sh = async (...cmd: string[]) => {
  const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { out: out + err, code: await p.exited };
};

export async function typst(dir: string, src: string, out: string, mitex = false) {
  const local = Bun.which("typst"), fonts = existsSync(`${cfg}/fonts`) ? `${cfg}/fonts` : null, pkgs = mitex && existsSync(`${import.meta.dir}/mitex`) ? `${import.meta.dir}/mitex` : null;
  const args = ["compile", ...(pkgs ? ["--package-cache-path", local ? pkgs : "/pkgs"] : []), ...(fonts ? ["--font-path", local ? fonts : "/fonts"] : []), src, out];
  const p = Bun.spawn(local ? [local, ...args] : ["docker", "run", "--rm", "--network", "none", "-u", `${process.getuid!()}`, "-v", `${dir}:/w`,
    ...(pkgs ? ["-v", `${pkgs}:/pkgs:ro`] : []), ...(fonts ? ["-v", `${fonts}:/fonts:ro`] : []), "-w", "/w", "ghcr.io/typst/typst:latest", ...args], { cwd: dir, stderr: "pipe" });
  if (await p.exited) throw new Error(await new Response(p.stderr).text());
}

export type Env = { net: string; mongo: boolean; mqtt: boolean };

export async function up(items: Item[]): Promise<Env> {
  const code = items.map(i => i.code).join("\n");
  const env = { net: `ca-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, mongo: /mongo/i.test(code), mqtt: /mqtt|paho/i.test(code) };
  await sh("docker", "network", "create", "--internal", "--label", "classroom-agent", env.net);
  if (env.mqtt) await sh("docker", "run", "-d", "--label", "classroom-agent", "--name", `${env.net}-mqtt`, "--network", env.net, "--network-alias", "mqtt", "eclipse-mosquitto:2", "mosquitto", "-c", "/mosquitto-no-auth.conf");
  if (env.mongo) {
    await sh("docker", "run", "-d", "--label", "classroom-agent", "--name", `${env.net}-mongo`, "--network", env.net, "--network-alias", "mongo", "--memory", "512m", "mongo:7");
    for (let t = 0; t < 30 && (await sh("docker", "exec", `${env.net}-mongo`, "mongosh", "--quiet", "--eval", "db.runCommand({ping:1}).ok")).code; t++) await Bun.sleep(1000);
  }
  return env;
}

export async function down(env: Env) {
  await sh("docker", "rm", "-f", "-v", `${env.net}-mongo`, `${env.net}-mqtt`);
  await sh("docker", "network", "rm", env.net);
}

export async function mongoDump(env: Env) {
  if (!env.mongo) return "";
  const js = `db.adminCommand({listDatabases:1}).databases.filter(d=>!["admin","config","local"].includes(d.name)).forEach(d=>{const x=db.getSiblingDB(d.name);x.getCollectionNames().forEach(c=>{print("## "+d.name+"."+c+" ("+x[c].countDocuments()+" docs)");x[c].find({},{_id:0}).limit(5).forEach(o=>print(JSON.stringify(o)))})})`;
  return (await sh("docker", "exec", `${env.net}-mongo`, "mongosh", "--quiet", "--eval", js)).out.trim();
}
