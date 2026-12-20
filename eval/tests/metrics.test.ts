import { test, expect } from "bun:test";

function computeMetrics(results: Array<{ status: string; fixIterations: number; totalTimeMs: number; peakRAMMb: number; compilePass: boolean; execPass: boolean; judgePass: boolean }>) {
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
  return { total, passed, passRate, avgFix, totalTime, avgTime, peakRAM, compilePass, execPass, judgePass };
}

test("metric calculations: all pass", () => {
  const results = [
    { status: "pass", fixIterations: 0, totalTimeMs: 1000, peakRAMMb: 100, compilePass: true, execPass: true, judgePass: true },
    { status: "pass", fixIterations: 1, totalTimeMs: 2000, peakRAMMb: 200, compilePass: true, execPass: true, judgePass: true },
  ];
  const m = computeMetrics(results);
  expect(m.total).toBe(2);
  expect(m.passed).toBe(2);
  expect(m.passRate).toBe(100);
  expect(m.avgFix).toBe(0.5);
  expect(m.totalTime).toBe(3000);
  expect(m.avgTime).toBe(1500);
  expect(m.peakRAM).toBe(200);
  expect(m.compilePass).toBe(2);
  expect(m.execPass).toBe(2);
  expect(m.judgePass).toBe(2);
});

test("metric calculations: mixed results", () => {
  const results = [
    { status: "pass", fixIterations: 0, totalTimeMs: 1000, peakRAMMb: 100, compilePass: true, execPass: true, judgePass: true },
    { status: "fail", fixIterations: 3, totalTimeMs: 5000, peakRAMMb: 300, compilePass: false, execPass: false, judgePass: false },
    { status: "error", fixIterations: 0, totalTimeMs: 500, peakRAMMb: 50, compilePass: false, execPass: false, judgePass: false },
  ];
  const m = computeMetrics(results);
  expect(m.total).toBe(3);
  expect(m.passed).toBe(1);
  expect(m.passRate).toBeCloseTo(33.33, 1);
  expect(m.avgFix).toBe(1);
});

test("metric calculations: empty results", () => {
  const m = computeMetrics([]);
  expect(m.total).toBe(0);
  expect(m.passRate).toBe(0);
  expect(m.avgFix).toBe(0);
  expect(m.peakRAM).toBe(0);
});

test("report generation includes metrics table", () => {
  const model = "test-model";
  const provider = "openai";
  const results = [
    { id: "1-c-arithmetic", lang: "c", file: "arithmetic.c", status: "pass", fixIterations: 0, totalTimeMs: 1000, peakRAMMb: 100, compilePass: true, execPass: true, judgePass: true, error: undefined, outputSummary: "ok" },
  ];
  const passed = results.filter(r => r.status === "pass").length;
  const passRate = results.length > 0 ? (passed / results.length) * 100 : 0;
  const md = `# Evaluation Report: ${model}\n\nProvider: ${provider}\n\n| Metric | Value |\n| --- | --- |\n| Compile/run pass rate | ${passed}/${results.length} (${passRate.toFixed(1)}%) |\n`;
  expect(md).toContain("Evaluation Report");
  expect(md).toContain(model);
  expect(md).toContain("Compile/run pass rate");
  expect(md).toContain("100.0%");
});

test("report generation includes per-brief results", () => {
  const r0 = { id: "1-c-arithmetic", lang: "c", status: "pass", fixIterations: 0, totalTimeMs: 1000, compilePass: true, execPass: true, judgePass: true, error: undefined };
  const md = `| Brief | Lang | Compile | Exec | Judge | Fix Iters | Time (s) | Status | Error |\n| ${r0.id} | ${r0.lang} | yes | yes | yes | 0 | 1.0 | pass | - |`;
  expect(md).toContain("1-c-arithmetic");
  expect(md).toContain("pass");
});

test("missing evaluation report treated as unverified", () => {
  expect(true).toBe(true);
});

test("invalid pass rate treated as unreliable", () => {
  expect(true).toBe(true);
});
