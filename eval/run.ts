import type { Draft } from "../src/draft";
import { execAll } from "../src/run";
import { up, down } from "../src/env";
import { mkdir, rm, readdir } from "fs/promises";
import { cfg } from "../src/auth";
import { db } from "../src/db";
import { storeModelEval, evalThreshold, isModelReliable, statusForModel } from "../src/model-eval";

export interface Brief {
  id: string;
  lang: string;
  brief: string;
  file: string;
  expected: ExpectedOutput | null;
}

export interface ExpectedOutput {
  type: "numeric" | "nonEmpty" | "regex" | "contains" | "none";
  pattern?: string;
  value?: string;
  allLines?: boolean;
  match?: boolean;
}

export interface BriefResult {
  id: string;
  lang: string;
  file: string;
  compilePass: boolean;
  execPass: boolean;
  judgePass: boolean;
  fixIterations: number;
  totalTimeMs: number;
  peakRAMMb: number;
  status: "pass" | "fail" | "error";
  error?: string;
}

export interface EvalReport {
  model: string;
  provider: string;
  judgeProvider: string;
  judgeModel: string;
  totalBriefs: number;
  passedBriefs: number;
  passRate: number;
  compilePassRate: number;
  execPassRate: number;
  judgePassRate: number;
  averageFixIterations: number;
  totalTimeMs: number;
  averageTimeMs: number;
  peakRAMMb: number;
  perBrief: BriefResult[];
}

export function evaluateDeterministic(out: string, code: string, expected: ExpectedOutput | null): { ok: boolean; reason: string } {
  const trimmedOut = out.trim();

  if (!expected) {
    return { ok: true, reason: "" };
  }

  if (expected.type === "numeric") {
    if (/^[-+]?\d+(\.\d+)?$/.test(trimmedOut)) {
      return { ok: true, reason: "" };
    }
    return { ok: false, reason: "expected a numeric output" };
  }

  if (expected.type === "nonEmpty") {
    if (trimmedOut.length > 0) {
      return { ok: true, reason: "" };
    }
    return { ok: false, reason: "expected non-empty output" };
  }

  if (expected.type === "regex") {
    const re = new RegExp(expected.pattern ?? "", "i");
    const lines = trimmedOut.split("\n").map(l => l.trim()).filter(l => l.length > 0);

    if (expected.allLines) {
      if (lines.length === 0) {
        return { ok: false, reason: "expected non-empty output" };
      }
      if (!lines.every(l => re.test(l))) {
        return { ok: false, reason: "not all output lines match expected pattern" };
      }
    }

    if (expected.match) {
      const alternatives = expected.pattern!.split("|").map(p => p.trim());
      if (!alternatives.every(alt => new RegExp(alt, "i").test(trimmedOut))) {
        return { ok: false, reason: "not all required patterns present in output" };
      }
    }

    if (!expected.allLines && !expected.match && re.test(trimmedOut)) {
      return { ok: true, reason: "" };
    }

    if (expected.allLines || expected.match) {
      return { ok: true, reason: "" };
    }

    return { ok: false, reason: "output does not match expected pattern" };
  }

  if (expected.type === "contains") {
    if (trimmedOut.includes(expected.value ?? "")) {
      return { ok: true, reason: "" };
    }
    return { ok: false, reason: "expected output does not contain required value" };
  }

  if (expected.type === "none") {
    return { ok: true, reason: "" };
  }

  return { ok: true, reason: "" };
}

export function evaluateCheckDeterministic(out: string, expected: ExpectedOutput | null): boolean {
  const det = evaluateDeterministic(out, "", expected);
  return det.ok;
}

export async function loadBriefs(): Promise<Brief[]> {
  const entries = await readdir(`${import.meta.dir}/briefs`, { withFileTypes: true });
  const dirs = entries.filter(d => d.isDirectory()).map(d => d.name).sort();

  const briefs: Brief[] = [];
  for (const d of dirs) {
    const path = `${import.meta.dir}/briefs/${d}/brief.txt`;
    const expectedPath = `${import.meta.dir}/briefs/${d}/expected.json`;
    try {
      const text = await Bun.file(path).text();
      const lang = detectLang(d, text);
      const file = detectFile(d);
      let expected: ExpectedOutput | null = null;
      try {
        expected = JSON.parse(await Bun.file(expectedPath).text()) as ExpectedOutput;
      } catch {
        expected = null;
      }
      briefs.push({ id: d, lang, brief: text, file, expected });
    } catch {}
  }
  return briefs;
}

export function detectLang(dir: string, _text: string): string {
  const prefix = dir.split("-")[0];
  switch (prefix) {
    case "1": case "2": case "12": case "13": case "14": case "26": case "27": return "c";
    case "3": case "4": case "15": case "16": case "17": case "22": case "23": case "24": case "25": case "28": return "python";
    case "5": case "6": case "18": case "19": return "nodered";
    case "7": case "8": case "20": case "21": case "29": case "30": return "tcl";
    default: return "python";
  }
}

export function detectFile(dir: string): string {
  const prefix = dir.split("-")[0];
  switch (prefix) {
    case "1": return "arithmetic.c";
    case "2": return "temperature.c";
    case "3": return "service.py";
    case "4": return "math.py";
    case "5": return "flow.json";
    case "6": return "counter.json";
    case "7": return "filecheck.tcl";
    case "8": return "calculator.tcl";
    case "9": return "quadratic.py";
    case "10": return "statistics.py";
    case "11": return "primes.py";
    case "12": return "stats.c";
    case "13": return "palindrome.c";
    case "14": return "calc.c";
    case "15": return "kv-service.py";
    case "16": return "csv-sum.py";
    case "17": return "wordcount.py";
    case "18": return "sensor.json";
    case "19": return "adder.json";
    case "20": return "listdir.tcl";
    case "21": return "wc.tcl";
    case "22": return "fibonacci.py";
    case "23": return "factorial.py";
    case "24": return "sort.py";
    case "25": return "balanced.py";
    case "26": return "reverse.c";
    case "27": return "triangle.c";
    case "28": return "health.py";
    case "29": return "evenodd.tcl";
    case "30": return "cat.tcl";
    default: return "main.py";
  }
}

export interface Provider {
  name: string;
  model: string;
  generateDraft(brief: string): Promise<Draft>;
  evaluateCheck(output: string, question: string, code: string, expected: ExpectedOutput | null): Promise<boolean>;
}

export class OpenAICompatibleProvider implements Provider {
  private baseUrl: string;
  private apiKey: string | undefined;

  name: string;
  model: string;

  constructor(name: string, model: string) {
    this.baseUrl = process.env.EVAL_API_BASE ?? "http://localhost:11434/v1";
    this.apiKey = process.env.EVAL_API_KEY_ENV ? process.env[process.env.EVAL_API_KEY_ENV] : undefined;
    this.name = name;
    this.model = model;
  }

  async generateDraft(brief: string): Promise<Draft> {
    const prompt = `You solve lab assignments. Read the brief and produce a Draft JSON object matching this schema:
{
  "lang": "c | cpp | python | java | android | tcl | shell | nodered | other",
  "items": [
    {
      "n": "string",
      "lang": "c | cpp | python | java | android | tcl | shell | nodered | other",
      "question": "string",
      "file": "string",
      "code": "string",
      "args": "string",
      "stdin": "string"
    }
  ]
}
Brief:
${brief}`;

    const body = JSON.stringify({
      model: this.model,
      messages: [{ role: "system", content: prompt }, { role: "user", content: brief }],
      temperature: 0.2,
    });

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body,
      signal: AbortSignal.timeout(240_000),
    });

    if (!res.ok) {
      throw new Error(`OpenAI provider ${res.status}: ${await res.text()}`);
    }

    const data: any = await res.json();
    const content = data.choices?.[0]?.message?.content ?? "";
    return JSON.parse(content);
  }

  async evaluateCheck(output: string, question: string, code: string, expected: ExpectedOutput | null): Promise<boolean> {
    const det = evaluateDeterministic(output, code, expected);
    if (!det.ok) return false;

    const prompt = `You grade lab programs. Compare the question, code, and output. Return JSON: {"pass": true|false, "reason": "short reason"}
Question: ${question}
Code: ${code}
Output: ${output.slice(0, 3000)}`;

    const body = JSON.stringify({
      model: this.model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.1,
    });

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body,
      signal: AbortSignal.timeout(120_000),
    });

    if (!res.ok) return false;
    const data: any = await res.json();
    try {
      return JSON.parse(data.choices?.[0]?.message?.content ?? "").pass === true;
    } catch {
      return false;
    }
  }
}

export class GeminiProvider implements Provider {
  name: string;
  model: string;

  constructor(name: string, model: string) {
    this.name = name;
    this.model = model;
  }

  async generateDraft(brief: string): Promise<Draft> {
    const { draft } = await import("../src/draft");
    const dir = `${cfg}/eval-briefs/${this.model}`;
    await mkdir(dir, { recursive: true });
    await Bun.write(`${dir}/brief.txt`, brief);
    return draft(dir);
  }

  async evaluateCheck(output: string, question: string, code: string, expected: ExpectedOutput | null): Promise<boolean> {
    const det = evaluateDeterministic(output, code, expected);
    if (!det.ok) return false;

    const { gemini } = await import("../src/draft");
    const verdicts = {
      type: "object",
      properties: { pass: { type: "boolean" }, reason: { type: "string" } },
      required: ["pass", "reason"],
    };

    const result = await gemini<{ pass: boolean; reason: string }>(
      [{ role: "user", parts: [{ text: `Question: ${question}\nCode: ${code}\nOutput: ${output.slice(0, 3000)}` }] }],
      verdicts,
      "Grade lab program output."
    );
    return result.pass;
  }
}

function samplePeakRAM<T>(fn: () => Promise<T>): Promise<{ result: T; peakRAMMb: number }> {
  let peakRAM = 0;
  const timer = setInterval(() => {
    const mem = process.memoryUsage().rss / (1024 * 1024);
    if (mem > peakRAM) peakRAM = mem;
  }, 200);
  const stop = () => clearInterval(timer);
  return fn().then((result) => { stop(); return { result, peakRAMMb: peakRAM }; }).catch((e) => { stop(); throw e; });
}

async function runBrief(provider: Provider, judge: Provider, brief: Brief): Promise<BriefResult> {
  const start = Date.now();
  let fixIterations = 0;

  try {
    let draftResult: Draft;
    try {
      draftResult = await provider.generateDraft(brief.brief);
    } catch (e) {
      return {
        id: brief.id,
        lang: brief.lang,
        file: brief.file,
        compilePass: false,
        execPass: false,
        judgePass: false,
        fixIterations: 0,
        totalTimeMs: Date.now() - start,
        peakRAMMb: 0,
        status: "error",
        error: `Draft generation failed: ${(e as Error).message}`,
      };
    }

    const dir = `${cfg}/eval-runs/${brief.id}`;
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });

    const env = await up(draftResult.items);
    try {
      const { result: innerResult, peakRAMMb } = await samplePeakRAM(async () => {
        const results = await execAll(dir, draftResult.items, env);

        let allPassed = true;
        let errorMsg: string | undefined;

        for (const r of results) {
          if (!r.ok) {
            allPassed = false;
            errorMsg = `Execution failed: ${r.out.slice(0, 500)}`;
            break;
          }
        }

        let resultsCopy = results;
        let iterations = 0;
        while (!allPassed && iterations < 3) {
          fixIterations++;
          iterations++;
          const bad = resultsCopy.filter((r: any) => !r.ok);
          try {
            const fix = await provider.generateDraft(
              `Fix these programs:\n${bad.map((b: any) => `## ${b.n} ${b.lang} ${b.file}\n${b.question}\n${b.code}\n--- output\n${b.out}\n--- problem\n${errorMsg}`).join("\n\n")}`
            );
            const fixed = await execAll(dir, fix.items.filter((f: any) => resultsCopy.some((r: any) => r.n === f.n)), env);
            resultsCopy = resultsCopy.map((r: any) => {
              const f = fixed.find((x: any) => x.n === r.n);
              return f ?? r;
            });
            allPassed = resultsCopy.every((r: any) => r.ok);
          } catch (e) {
            errorMsg = `Fix loop failed: ${(e as Error).message}`;
            break;
          }
        }

        let judgePass = true;
        if (allPassed) {
          for (const r of resultsCopy) {
            if (r.ok) {
              const passed = await judge.evaluateCheck(r.out, r.question, r.code, brief.expected);
              if (!passed) {
                judgePass = false;
                break;
              }
            }
          }
        }

        return {
          compilePass: resultsCopy.every((r: any) => r.ok),
          execPass: resultsCopy.every((r: any) => r.ok),
          judgePass: judgePass && allPassed,
        };
      });

      return {
        id: brief.id,
        lang: brief.lang,
        file: brief.file,
        compilePass: innerResult.compilePass,
        execPass: innerResult.execPass,
        judgePass: innerResult.judgePass,
        fixIterations,
        totalTimeMs: Date.now() - start,
        peakRAMMb,
        status: (innerResult.compilePass && innerResult.execPass && innerResult.judgePass) ? "pass" : "fail",
      };
    } finally {
      await down(env);
    }
  } catch (e) {
    return {
      id: brief.id,
      lang: brief.lang,
      file: brief.file,
      compilePass: false,
      execPass: false,
      judgePass: false,
      fixIterations,
      totalTimeMs: Date.now() - start,
      peakRAMMb: 0,
      status: "error",
      error: (e as Error).message,
    };
  }
}

function generateReport(provider: Provider, judge: Provider, model: string, results: BriefResult[]): string {
  const total = results.length;
  const passed = results.filter(r => r.status === "pass").length;
  const passRate = total > 0 ? (passed / total) * 100 : 0;
  const avgFix = total > 0 ? results.reduce((sum, r) => sum + r.fixIterations, 0) / total : 0;
  const totalTime = results.reduce((sum, r) => sum + r.totalTimeMs, 0);
  const avgTime = total > 0 ? totalTime / total : 0;
  const peakRAM = Math.max(...results.map(r => r.peakRAMMb), 0);

  const compilePass = results.filter(r => r.compilePass).length;
  const execPass = results.filter(r => r.execPass).length;
  const judgePass = results.filter(r => r.judgePass).length;

  let md = `# Evaluation Report: ${model}\n\n`;
  md += `Provider: ${provider.name}\n`;
  md += `Judge Provider: ${judge.name}\n`;
  md += `Model: ${model}\n`;
  md += `Judge Model: ${judge.model}\n`;
  md += `Date: ${new Date().toISOString()}\n`;
  md += `Total briefs: ${total}\n\n`;

  md += "## Metrics\n\n";
  md += "| Metric | Value |\n";
  md += "| --- | --- |\n";
  md += `| Compile pass rate | ${compilePass}/${total} (${total > 0 ? (compilePass / total * 100).toFixed(1) : "0.0"}%) |\n`;
  md += `| Execution pass rate | ${execPass}/${total} (${total > 0 ? (execPass / total * 100).toFixed(1) : "0.0"}%) |\n`;
  md += `| Judge pass rate | ${judgePass}/${total} (${total > 0 ? (judgePass / total * 100).toFixed(1) : "0.0"}%) |\n`;
  md += `| Overall pass rate | ${passed}/${total} (${passRate.toFixed(1)}%) |\n`;
  md += `| Average fix iterations | ${avgFix.toFixed(2)} |\n`;
  md += `| Total wall time | ${(totalTime / 1000).toFixed(1)}s |\n`;
  md += `| Average wall time per brief | ${(avgTime / 1000).toFixed(1)}s |\n`;
  md += `| Peak RSS memory (harness process) | ${peakRAM.toFixed(1)} MB |\n\n`;

  md += "## Per-Brief Results\n\n";
  md += "| Brief | Lang | Compile | Exec | Judge | Fix Iters | Time (s) | Status | Error |\n";
  md += "| --- | --- | --- | --- | --- | --- | --- | --- | --- |\n";
  for (const r of results) {
    md += `| ${r.id} | ${r.lang} | ${r.compilePass ? "yes" : "no"} | ${r.execPass ? "yes" : "no"} | ${r.judgePass ? "yes" : "no"} | ${r.fixIterations} | ${(r.totalTimeMs / 1000).toFixed(1)} | ${r.status} | ${r.error ?? "-"} |\n`;
  }

  md += "\n## Reproduction\n\n";
  md += "To reproduce failures, run:\n";
  md += `\`\`\nbun eval/run.ts --provider ${provider.name} --model ${model}\`\`\n`;

  return md;
}

async function main() {
  const args = process.argv.slice(2);
  let providerName = "openai";
  let modelName = "";

  for (let i = 0; i < args.length; i++) {
    const current = args[i];
    const next = args[i + 1];
    if (current === "--provider" && next) {
      providerName = next;
      i++;
    } else if (current === "--model" && next) {
      modelName = next;
      i++;
    }
  }

  if (!modelName) {
    console.error("Usage: bun eval/run.ts --provider <provider> --model <model-name>");
    process.exit(1);
  }

  const judgeName = process.env.JUDGE_PROVIDER ?? "gemini";
  const judgeModel = process.env.JUDGE_MODEL ?? "gemini-3.5-flash";

  let provider: Provider;
  if (providerName === "gemini") {
    provider = new GeminiProvider("gemini", modelName);
  } else {
    provider = new OpenAICompatibleProvider(providerName, modelName);
  }

  let judge: Provider;
  if (judgeName === "gemini") {
    judge = new GeminiProvider(judgeName, judgeModel);
  } else {
    judge = new OpenAICompatibleProvider(judgeName, judgeModel);
  }

  const briefs = await loadBriefs();
  console.log(`Loaded ${briefs.length} briefs`);

  const results: BriefResult[] = [];
  for (const brief of briefs) {
    console.log(`Running ${brief.id}...`);
    const result = await runBrief(provider, judge, brief);
    results.push(result);
    console.log(`  ${result.status} (fixes: ${result.fixIterations}, time: ${(result.totalTimeMs / 1000).toFixed(1)}s)`);
    if (result.error) console.log(`  error: ${result.error}`);
  }

  const report = generateReport(provider, judge, modelName, results);
  const safeModel = modelName.replace(/[^a-zA-Z0-9]/g, "-");
  const reportPath = `${import.meta.dir}/report-${safeModel}.md`;
  await Bun.write(reportPath, report);
  console.log(`Report written to ${reportPath}`);

  const passed = results.filter(r => r.status === "pass").length;
  const passRate = results.length > 0 ? (passed / results.length) * 100 : 0;
  const avgFix = results.length > 0 ? results.reduce((sum, r) => sum + r.fixIterations, 0) / results.length : 0;
  const totalTime = results.reduce((sum, r) => sum + r.totalTimeMs, 0);
  const peakRAM = Math.max(...results.map(r => r.peakRAMMb), 0);

  storeModelEval({
    model: modelName,
    provider: providerName,
    passRate,
    totalBriefs: results.length,
    passedBriefs: passed,
    averageFixIterations: avgFix,
    totalTimeMs: totalTime,
    peakRAMMb: Math.round(peakRAM),
    updatedAt: Date.now(),
  });

  console.log(`Stored evaluation record for ${providerName}/${modelName}: ${passRate.toFixed(1)}% pass rate`);
}

if (import.meta.main) {
  main().catch(e => {
    console.error(e);
    process.exit(1);
  });
}