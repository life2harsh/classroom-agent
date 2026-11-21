import { chromium, type Browser } from "playwright-core";
import { mongoDump, sh, type Env } from "./env";

const image = "classroom-agent/nodered:1";
const shell = "chromedp/headless-shell:latest";
let lock = Promise.resolve();

const logsOf = async (name: string) => (await sh("docker", "logs", name)).out;
const until = async (name: string, text: string, secs: number) => {
  for (let t = 0; t < secs && !(await logsOf(name)).includes(text); t++) await Bun.sleep(1000);
};

async function browse(net: string, tag: string) {
  const name = `${tag}-shell`;
  await sh("docker", "run", "-d", "--label", "classroom-agent", "--name", name, "-p", "127.0.0.1::9222", "--memory", "512m", shell);
  await sh("docker", "network", "connect", net, name);
  const port = (await sh("docker", "port", name, "9222")).out.trim().split(":").pop();
  let browser: Browser | undefined;
  for (let t = 0; t < 20 && !browser; t++) browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(async () => (await Bun.sleep(500), undefined));
  if (!browser) return null;
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await page.goto("http://nr:1880/", { timeout: 30000 });
  await page.waitForSelector("#red-ui-workspace-chart .red-ui-flow-node", { timeout: 20000 }).catch(() => {});
  await page.evaluate(() => (globalThis as any).RED?.sidebar?.show("debug"));
  return { browser, page };
}

function debugLines(logs: string) {
  const lines: string[] = [];
  let keep = false;
  for (const l of logs.slice(logs.indexOf("Started flows")).split("\n").slice(1)) {
    if (/^\d+ \w+ [\d:]+ - /.test(l)) keep = /\[debug:|\[error\]|\[warn\] \[function/.test(l);
    if (/^\(node:\d+\)|^\(Use `/.test(l)) keep = false;
    if (keep) lines.push(l.replace(/^\d+ \w+ [\d:]+ - \[\w+\] /, ""));
  }
  return lines;
}

export async function runFlow(dir: string, file: string, flowText: string, env: Env) {
  const prev = lock;
  let release!: () => void;
  lock = new Promise(r => (release = r));
  await prev;
  const tag = `${env.net}-${Date.now().toString(36)}`, nr = `${tag}-nr`, stem = file.replace(/\.json$/, "");
  try {
    const flow: any[] = JSON.parse(flowText);
    for (const n of flow) if (n.type === "debug") Object.assign(n, { console: true, tosidebar: true });
    await Bun.write(`${dir}/${file}`, JSON.stringify(flow, null, 1));
    await sh("docker", "run", "-d", "--label", "classroom-agent", "--name", nr, "--network", env.net, "--network-alias", "nr", "--memory", "384m",
      "-v", `${dir}/${file}:/data/flows.json`, image, "--safe");
    await until(nr, "Server now running", 30);
    const view = await browse(env.net, tag).catch(() => null);
    await sh("docker", "exec", nr, "node", "-e",
      `fetch("http://127.0.0.1:1880/flows/state",{method:"POST",headers:{"content-type":"application/json"},body:'{"state":"start"}'})`);
    await until(nr, "Started flows", 15);
    await Bun.sleep(8000);
    const shots: string[] = [];
    if (view) {
      await view.page.screenshot({ path: `${dir}/${stem}-flow.png` }), shots.push(`${stem}-flow.png`);
      if (flow.some(n => String(n.type).startsWith("ui_"))) {
        await view.page.goto("http://nr:1880/ui/", { timeout: 30000 });
        await view.page.waitForTimeout(4000);
        await view.page.screenshot({ path: `${dir}/${stem}-ui.png` }), shots.push(`${stem}-ui.png`);
      }
      await view.browser.close();
    }
    const logs = await logsOf(nr), started = logs.includes("Started flows"), lines = debugLines(logs);
    const db = await mongoDump(env);
    const out = [lines.join("\n") || "(no debug output)", db && `--- MongoDB\n${db}`].filter(Boolean).join("\n\n");
    return { out: started ? out : `Node-RED failed to start:\n${logs.slice(-1500)}`, ok: started && !lines.some(l => l.startsWith("[error]") || /^\[\w+:[^\]]+\] Error/.test(l)), shots };
  } catch (e) {
    return { out: `flow run failed: ${(e as Error).message}`, ok: false, shots: [] };
  } finally {
    await sh("docker", "rm", "-f", "-v", nr, `${tag}-shell`);
    release();
  }
}

export const summary = (flowText: string) => {
  try {
    const flow: any[] = JSON.parse(flowText);
    const list = flow.filter(n => n.x !== undefined).map(n => `${n.type}${n.name ? ` "${n.name}"` : ""}`).join("\n");
    const funcs = flow.filter(n => n.type === "function").map(n => `function "${n.name || n.id}":\n${n.func}`).join("\n\n");
    return `Nodes:\n${list}${funcs ? `\n\n${funcs}` : ""}`;
  } catch { return flowText; }
};
