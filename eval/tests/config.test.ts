import { test, expect, beforeEach, afterEach } from "bun:test";
import { evalThreshold, isModelReliable, statusForModel, storeModelEval, getModelEval } from "../../src/model-eval";

beforeEach(() => {
  process.env.FORCE_TEST_DB = `${import.meta.dir}/.test-db.sqlite`;
});

afterEach(() => {
  delete process.env.FORCE_TEST_DB;
});

test("eval threshold default is 70", () => {
  expect(evalThreshold()).toBe(70);
});

test("eval threshold rejects invalid values", () => {
  const original = process.env.EVAL_THRESHOLD;
  process.env.EVAL_THRESHOLD = "abc";
  expect(evalThreshold()).toBe(70);
  process.env.EVAL_THRESHOLD = "-5";
  expect(evalThreshold()).toBe(70);
  process.env.EVAL_THRESHOLD = "150";
  expect(evalThreshold()).toBe(70);
  process.env.EVAL_THRESHOLD = "90";
  expect(evalThreshold()).toBe(90);
  if (original === undefined) delete process.env.EVAL_THRESHOLD;
  else process.env.EVAL_THRESHOLD = original;
});

test("isModelReliable returns false for missing record", () => {
  expect(isModelReliable("nonexistent-model", "openai")).toBe(false);
  expect(isModelReliable("any-model", "gemini")).toBe(false);
});

test("store and retrieve model eval record", () => {
  const record = {
    model: "test-model", provider: "openai",
    passRate: 85.5, totalBriefs: 20, passedBriefs: 17,
    averageFixIterations: 1.2, totalTimeMs: 120000, peakRAMMb: 256, updatedAt: Date.now(),
  };
  storeModelEval(record);
  const retrieved = getModelEval("test-model", "openai");
  expect(retrieved?.model).toBe("test-model");
  expect(retrieved?.provider).toBe("openai");
  expect(retrieved?.passRate).toBe(85.5);
  expect(retrieved?.totalBriefs).toBe(20);
  expect(retrieved?.passedBriefs).toBe(17);
});

test("model eval records identified by provider and model", () => {
  const openaiRecord = {
    model: "qwen2.5-coder-7b", provider: "openai",
    passRate: 90, totalBriefs: 20, passedBriefs: 18,
    averageFixIterations: 1.0, totalTimeMs: 100000, peakRAMMb: 200, updatedAt: Date.now(),
  };
  const geminiRecord = {
    model: "qwen2.5-coder-7b", provider: "gemini",
    passRate: 50, totalBriefs: 20, passedBriefs: 10,
    averageFixIterations: 2.0, totalTimeMs: 200000, peakRAMMb: 300, updatedAt: Date.now(),
  };
  storeModelEval(openaiRecord);
  storeModelEval(geminiRecord);
  expect(getModelEval("qwen2.5-coder-7b", "openai")?.passRate).toBe(90);
  expect(getModelEval("qwen2.5-coder-7b", "gemini")?.passRate).toBe(50);
});

test("invalid eval records are rejected", () => {
  const now = Date.now();
  storeModelEval({ model: "bad1", provider: "openai", passRate: 150, totalBriefs: 20, passedBriefs: 17, averageFixIterations: 1, totalTimeMs: 100000, peakRAMMb: 200, updatedAt: now });
  storeModelEval({ model: "bad2", provider: "openai", passRate: 90, totalBriefs: 0, passedBriefs: 0, averageFixIterations: 1, totalTimeMs: 100000, peakRAMMb: 200, updatedAt: now });
  storeModelEval({ model: "bad3", provider: "openai", passRate: 90, totalBriefs: 20, passedBriefs: 25, averageFixIterations: 1, totalTimeMs: 100000, peakRAMMb: 200, updatedAt: now });
  storeModelEval({ model: "bad4", provider: "openai", passRate: -10, totalBriefs: 20, passedBriefs: 17, averageFixIterations: 1, totalTimeMs: 100000, peakRAMMb: 200, updatedAt: now });
  storeModelEval({ model: "bad5", provider: "openai", passRate: 90, totalBriefs: 20, passedBriefs: 17, averageFixIterations: -1, totalTimeMs: 100000, peakRAMMb: 200, updatedAt: now });
  expect(getModelEval("bad1", "openai")).toBeNull();
  expect(getModelEval("bad2", "openai")).toBeNull();
  expect(getModelEval("bad3", "openai")).toBeNull();
  expect(getModelEval("bad4", "openai")).toBeNull();
  expect(getModelEval("bad5", "openai")).toBeNull();
});

test("isModelReliable returns true when pass rate above threshold", () => {
  storeModelEval({
    model: "reliable-model", provider: "openai",
    passRate: 90, totalBriefs: 20, passedBriefs: 18,
    averageFixIterations: 1.0, totalTimeMs: 100000, peakRAMMb: 200, updatedAt: Date.now(),
  });
  expect(isModelReliable("reliable-model", "openai")).toBe(true);
});

test("isModelReliable returns true for gemini with passing record", () => {
  storeModelEval({
    model: "gemini-pro", provider: "gemini",
    passRate: 90, totalBriefs: 20, passedBriefs: 18,
    averageFixIterations: 1.0, totalTimeMs: 100000, peakRAMMb: 200, updatedAt: Date.now(),
  });
  expect(isModelReliable("gemini-pro", "gemini")).toBe(true);
});

test("isModelReliable returns false for gemini with failing record", () => {
  storeModelEval({
    model: "gemini-pro", provider: "gemini",
    passRate: 50, totalBriefs: 20, passedBriefs: 10,
    averageFixIterations: 2.0, totalTimeMs: 200000, peakRAMMb: 300, updatedAt: Date.now(),
  });
  expect(isModelReliable("gemini-pro", "gemini")).toBe(false);
});

test("isModelReliable returns false when pass rate below threshold", () => {
  storeModelEval({
    model: "unreliable-model", provider: "openai",
    passRate: 50, totalBriefs: 20, passedBriefs: 10,
    averageFixIterations: 2.0, totalTimeMs: 200000, peakRAMMb: 300, updatedAt: Date.now(),
  });
  expect(isModelReliable("unreliable-model", "openai")).toBe(false);
});

test("statusForModel returns unverified for unreliable model", () => {
  storeModelEval({
    model: "unreliable-model-2", provider: "openai",
    passRate: 30, totalBriefs: 20, passedBriefs: 6,
    averageFixIterations: 2.5, totalTimeMs: 300000, peakRAMMb: 400, updatedAt: Date.now(),
  });
  expect(statusForModel("unreliable-model-2", "openai", true)).toBe("review (unverified)");
});

test("statusForModel returns review for reliable model", () => {
  storeModelEval({
    model: "reliable-model-2", provider: "openai",
    passRate: 95, totalBriefs: 20, passedBriefs: 19,
    averageFixIterations: 0.5, totalTimeMs: 80000, peakRAMMb: 180, updatedAt: Date.now(),
  });
  expect(statusForModel("reliable-model-2", "openai", true)).toBe("review");
});

test("statusForModel returns unverified when execution failed", () => {
  expect(statusForModel("any-model", "openai", false)).toBe("review (unverified)");
});

test("getModelEval returns null for unknown model", () => {
  expect(getModelEval("does-not-exist", "openai")).toBeNull();
});

test("local model does not inherit gemini trusted status", () => {
  expect(isModelReliable("qwen2.5-coder-14b", "openai")).toBe(false);
});

test("gemini requires valid evaluation record", () => {
  expect(isModelReliable("gemini-3.5-flash", "gemini")).toBe(false);
  expect(isModelReliable("any-local-model", "gemini")).toBe(false);
});