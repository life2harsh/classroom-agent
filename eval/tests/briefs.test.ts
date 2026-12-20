import { test, expect, beforeEach, afterEach } from "bun:test";
import { loadBriefs, detectLang, detectFile } from "../run";

beforeEach(() => {
  process.env.FORCE_TEST_DB = `${import.meta.dir}/.test-db.sqlite`;
});

afterEach(() => {
  delete process.env.FORCE_TEST_DB;
});

test("briefs load successfully", async () => {
  const briefs = await loadBriefs();
  expect(briefs.length).toBeGreaterThanOrEqual(20);
  for (const b of briefs) {
    expect(b.id).toBeDefined();
    expect(b.lang).toBeDefined();
    expect(b.file).toBeDefined();
    expect(b.brief).toBeDefined();
  }
});

test("briefs cover all required domains", async () => {
  const briefs = await loadBriefs();
  const langs = new Set(briefs.map(b => b.lang));
  expect(langs.has("c")).toBe(true);
  expect(langs.has("python")).toBe(true);
  expect(langs.has("nodered")).toBe(true);
  expect(langs.has("tcl")).toBe(true);
  const mathBriefs = briefs.filter(b => b.id.includes("math"));
  expect(mathBriefs.length).toBeGreaterThan(0);
});

test("detectLang identifies C", () => {
  expect(detectLang("1-c-arithmetic", "")).toBe("c");
  expect(detectLang("12-c-stats", "")).toBe("c");
});

test("detectLang identifies Python", () => {
  expect(detectLang("3-python-service", "")).toBe("python");
  expect(detectLang("9-math-quadratic", "")).toBe("python");
});

test("detectLang identifies Node-RED", () => {
  expect(detectLang("5-nodered-flow", "")).toBe("nodered");
});

test("detectLang identifies Tcl", () => {
  expect(detectLang("7-tcl-filecheck", "")).toBe("tcl");
});

test("detectFile returns correct filenames", () => {
  expect(detectFile("1-c-arithmetic")).toBe("arithmetic.c");
  expect(detectFile("3-python-service")).toBe("service.py");
  expect(detectFile("5-nodered-flow")).toBe("flow.json");
  expect(detectFile("7-tcl-filecheck")).toBe("filecheck.tcl");
});

test("brief count is approximately 30", async () => {
  const briefs = await loadBriefs();
  expect(briefs.length).toBeGreaterThanOrEqual(25);
  expect(briefs.length).toBeLessThanOrEqual(40);
});
