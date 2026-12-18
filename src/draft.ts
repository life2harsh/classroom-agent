import { readdir } from "fs/promises";
import { cfg } from "./auth";

const keys = (await Bun.file(`${cfg}/gemini.key`).text()).split(/\s+/).filter(Boolean);
let turn = 0;
export const profile: Record<string, string> = await Bun.file(`${cfg}/profile.json`).json();
const models =(process.env.GEMINI_MODELS ?? "gemini-3.5-flash,gemini-3.8-flash,gemini-3-flash-preview,gemini-2.5-flash").split(",");

export type Item = { n: string; kind: "code" | "text"; lang: string; question: string; file: string; code: string; args: string; stdin: string; body: string | string[] };
export type Draft = { lang: string; items: Item[] };

const langs = { type: "string", enum: ["c", "cpp", "python", "java", "android", "tcl", "shell", "nodered", "other"] };
const kinds = { type: "string", enum: ["code", "text"] };
const schema = {
  type: "object",
  properties: {
    lang: langs,
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          n: { type: "string" }, kind: kinds, lang: langs, question: { type: "string" }, file: { type: "string" },
          code: { type: "string" }, args: { type: "string" }, stdin: { type: "string" }, body: { type: "array", items: { type: "string" } },
        },
        required: ["n", "kind", "lang", "question", "file", "code", "args", "stdin", "body"],
      },
    },
  },
  required: ["lang", "items"],
};

const rules = `You solve lab assignments. Read the brief and attachments, detect the language the lab expects, and answer every numbered question in order.
Set lang to the main language of the lab (use "other" if the lab is all theory or maths), and give every item its own kind ("code" or "text") and lang. When parts of a question need different tools (for example Node-RED for storage and Python for analysis, or a derivation followed by a program), make each part its own item (n like 1a, 1b) with its own kind and lang.
Items run in order inside one shared environment with live services: MongoDB at host "mongo" port 27017 and MQTT at broker "mqtt" port 1883. Later items must read what earlier items stored.
Python has pymongo, pandas, numpy, matplotlib, paho-mqtt and tabulate. Never write fallback or mock paths (try/except ImportError, fake data when a service is down), and never hard-code data that an earlier item was supposed to store.
For each code item give: n, kind "code", lang, the question text, a filename, the full program, command-line args (empty if none), stdin (empty if none) and empty body [].
For maths, derivations, proofs or written theory questions, set kind "text", lang "other", empty file, code, args and stdin, and put the answer in body as an array of lines (one string per line, "" for a paragraph break).
Write body as plain prose with inline maths in $...$ and display maths, equations or matrices in $$...$$ (using standard LaTeX such as \\frac, \\int, \\begin{bmatrix}...\\end{bmatrix}). Write \\% for literal percent signs, and always escape LaTeX backslashes in JSON (for example \\\\frac, \\\\times, \\\\begin, \\\\neq).
Programs must compile and run non-interactively, terminate on their own within 5 seconds, and print enough output to show they work.
Write clean, correct, concise code. No comments.
Name your own variables, functions and types in camelCase, short but clear (balance, lock, cond, worker). Never snake_case. Library and API names stay as they are.
Store IDs, roll numbers and phone numbers as strings, never int.
When sample data needs other people, use Indian names (Aarav Sharma, Priya Verma, Rohan Gupta) and Indian cities.
For ns2 labs set lang "tcl": never call nam or xgraph; in the finish proc compute the asked metrics (throughput, delay, packet delivery, drops) from the trace file with exec awk and puts them; when graphs are asked, write the data and plot it with exec gnuplot using "set terminal png" into a .png file in the current directory.
When any program draws a graph, save it as a .png file in the current directory instead of showing a window.
For Node-RED labs set lang "nodered" and make code a complete flows.json array (one tab plus its nodes, with x/y positions) that runs unattended:
trigger with inject nodes set to fire once on start, simulate sensor values in function nodes instead of real hardware, and send every result to debug nodes.
Available extra nodes: node-red-node-mongodb, node-red-dashboard (ui_*), node-red-node-random, node-red-contrib-moment.
For Android labs set lang "android", one item per app, always in Java (never Kotlin, never Jetpack Compose). Put the whole app in code as files, each starting with a line "=== <path>" relative to src/main:
"=== AndroidManifest.xml" (no package attribute, launcher activity exported), "=== java/com/lab/app/MainActivity.java" (package com.lab.app) and any other classes, "=== res/layout/....xml", "=== res/values/strings.xml" and other resources.
Use AppCompatActivity, XML layouts with ids, Theme.MaterialComponents.DayNight.DarkActionBar or Theme.AppCompat themes, minSdk 24. appcompat, material, constraintlayout and recyclerview are available; for anything else add "=== build.deps" with lines like implementation 'androidx.room:room-runtime:2.6.1'.
Log every result the question asks to observe with android.util.Log.i("Lab", ...). Declare every permission used; runtime permissions are auto-granted. Use only emulator-available hardware: sensors (accelerometer, gyroscope, magnetic field, light, proximity, pressure, temperature, humidity) and location work, camera and Bluetooth do not.
For Android items, args is the UI script that demonstrates the app, one command per line: "tap <view id or visible text>", "type <view id> <text>", "sensor <acceleration|gyroscope|magnetic-field|light|proximity|pressure|temperature|humidity> <v1:v2:v3 or v>", "geo <lon> <lat>", "scroll", "back", "rotate", "wait <seconds>", "shot <caption>". A screenshot is taken at launch; add a shot after every state worth showing.
Where a question asks for the student's own details, use: ${Object.entries(profile).map(([k, v]) => `${k}: ${v}`).join(", ")}.`;

async function docx(path: string) {
  const xml = await new Response(Bun.spawn(["unzip", "-p", path, "word/document.xml"]).stdout).text();
  return xml.replace(/<\/w:p>/g, "\n").replace(/<w:tab\/>/g, "\t").replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

async function parts(dir: string) {
  const out: object[] = [];
  for (const f of await readdir(dir)) {
    const p = `${dir}/${f}`;
    if (f.endsWith(".pdf")) out.push({ inlineData: { mimeType: "application/pdf", data: Buffer.from(await Bun.file(p).arrayBuffer()).toString("base64") } });
    else if (f.endsWith(".docx")) out.push({ text: `--- ${f}\n${await docx(p)}` });
    else if (/\.(txt|csv|c|py|tcl|java|json)$/.test(f)) out.push({ text: `--- ${f}\n${await Bun.file(p).text()}` });
  }
  return out;
}

export async function gemini<T = Draft>(contents: object[], shape: object = schema, system = rules): Promise<T> {
  const pairs = models.length * keys.length;
  for (let i = 0, k = turn++; ; i++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${models[Math.floor(i / keys.length) % models.length]}:generateContent`, {
      method: "POST",
      signal: AbortSignal.timeout(240000),
      headers: { "content-type": "application/json", "x-goog-api-key": keys[(k + i) % keys.length]! },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { responseMimeType: "application/json", responseSchema: shape },
      }),
    }).catch(e => (i < pairs * 2 ? null : Promise.reject(e)));
    if (!r || ((r.status === 429 || r.status === 404 || r.status >= 500) && i < pairs * 3)) { await Bun.sleep((i + 1) % pairs ? 1000 : 30000); continue; }
    const j: any = await r.json();
    if (!r.ok) throw new Error(`gemini ${r.status}: ${j.error?.message}`);
    return JSON.parse(j.candidates[0].content.parts[0].text);
  }
}

export const draft = async (dir: string, note?: string) => gemini([{ role: "user", parts: [...await parts(dir), ...(note ? [{ text: note }] : [])] }]);
