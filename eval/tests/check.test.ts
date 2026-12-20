import { test, expect } from "bun:test";
import { evaluateCheckDeterministic, evaluateDeterministic } from "../run";

const arithmeticExpected = { type: "regex", pattern: "sum:|difference:|product:|quotient:", match: true } as const;
const temperatureExpected = { type: "numeric" } as const;
const serviceExpected = { type: "nonEmpty" } as const;
const quadraticExpected = { type: "contains", value: "Root" } as const;
const primesExpected = { type: "regex", pattern: "^\\d+$", allLines: true } as const;
const noderedExpected = { type: "contains", value: "Started flows" } as const;
const filecheckExpected = { type: "contains", value: "File exists" } as const;

// C arithmetic
test("execution-first: C arithmetic with all output lines passes", () => {
  const ok = evaluateCheckDeterministic("sum: 5\ndifference: 1\nproduct: 6\nquotient: 0\n", arithmeticExpected);
  expect(ok).toBe(true);
});

test("execution-first: C arithmetic missing output lines fails", () => {
  const ok = evaluateCheckDeterministic("sum: 5\n", arithmeticExpected);
  expect(ok).toBe(false);
});

// C temperature
test("execution-first: C temperature numeric output passes", () => {
  const ok = evaluateCheckDeterministic("212.0", temperatureExpected);
  expect(ok).toBe(true);
});

test("execution-first: C temperature non-numeric output fails", () => {
  const ok = evaluateCheckDeterministic("hello", temperatureExpected);
  expect(ok).toBe(false);
});

test("execution-first: C temperature empty output fails", () => {
  const ok = evaluateCheckDeterministic("", temperatureExpected);
  expect(ok).toBe(false);
});

// Python service
test("execution-first: Python service with output passes", () => {
  const ok = evaluateCheckDeterministic("server running on port 8080", serviceExpected);
  expect(ok).toBe(true);
});

test("execution-first: Python service without output fails", () => {
  const ok = evaluateCheckDeterministic("", serviceExpected);
  expect(ok).toBe(false);
});

// Python quadratic
test("execution-first: Python quadratic with Root output passes", () => {
  const ok = evaluateCheckDeterministic("Root 1: 2.0\nRoot 2: -3.0", quadraticExpected);
  expect(ok).toBe(true);
});

test("execution-first: Python quadratic without Root output fails", () => {
  const ok = evaluateCheckDeterministic("done", quadraticExpected);
  expect(ok).toBe(false);
});

// Python primes with allLines
test("execution-first: Python prime numbers one per line passes", () => {
  const ok = evaluateCheckDeterministic("2\n3\n5", primesExpected);
  expect(ok).toBe(true);
});

test("execution-first: Python prime numbers non-numeric fails", () => {
  const ok = evaluateCheckDeterministic("hello\nworld", primesExpected);
  expect(ok).toBe(false);
});

test("execution-first: Python prime numbers mixed lines fail", () => {
  const ok = evaluateCheckDeterministic("2\nhello\n5", primesExpected);
  expect(ok).toBe(false);
});

test("execution-first: Python prime numbers empty output fails", () => {
  const ok = evaluateCheckDeterministic("", primesExpected);
  expect(ok).toBe(false);
});

// Tcl file check
test("execution-first: Tcl file check passes", () => {
  const ok = evaluateCheckDeterministic("File exists: /tmp/test", filecheckExpected);
  expect(ok).toBe(true);
});

test("execution-first: Tcl file check missing value fails", () => {
  const ok = evaluateCheckDeterministic("something else", filecheckExpected);
  expect(ok).toBe(false);
});

// Node-RED
test("execution-first: Node-RED started flows passes", () => {
  const ok = evaluateCheckDeterministic("Server now running\nStarted flows", noderedExpected);
  expect(ok).toBe(true);
});

test("execution-first: Node-RED not started fails", () => {
  const ok = evaluateCheckDeterministic("Error: port in use", noderedExpected);
  expect(ok).toBe(false);
});

// Missing expected metadata
test("evaluateDeterministic returns ok when no expected is set", () => {
  const result = evaluateDeterministic("anything", "", null);
  expect(result.ok).toBe(true);
});

test("evaluateCheckDeterministic returns ok when no expected is set", () => {
  expect(evaluateCheckDeterministic("anything", null)).toBe(true);
});

// Numeric edge cases
test("execution-first: numeric accepts negative", () => {
  const ok = evaluateCheckDeterministic("-5", { type: "numeric" });
  expect(ok).toBe(true);
});

test("execution-first: numeric accepts decimal", () => {
  const ok = evaluateCheckDeterministic("3.14", { type: "numeric" });
  expect(ok).toBe(true);
});

test("execution-first: numeric rejects text", () => {
  const ok = evaluateCheckDeterministic("abc", { type: "numeric" });
  expect(ok).toBe(false);
});

test("execution-first: numeric rejects empty", () => {
  const ok = evaluateCheckDeterministic("", { type: "numeric" });
  expect(ok).toBe(false);
});

// NonEmpty edge cases
test("execution-first: nonEmpty rejects whitespace-only output", () => {
  const ok = evaluateCheckDeterministic("   ", { type: "nonEmpty" });
  expect(ok).toBe(false);
});

// Regex without flags
test("execution-first: regex without allLines or match checks full string", () => {
  const ok = evaluateCheckDeterministic("sum: 5\ndifference: 1", { type: "regex", pattern: "sum:" });
  expect(ok).toBe(true);
});

test("execution-first: regex without allLines or match rejects missing pattern", () => {
  const ok = evaluateCheckDeterministic("sum: 5\ndifference: 1", { type: "regex", pattern: "product:" });
  expect(ok).toBe(false);
});

// Invalid/missing metadata
test("execution-first: contains with empty value passes", () => {
  const ok = evaluateCheckDeterministic("anything", { type: "contains", value: "" });
  expect(ok).toBe(true);
});

test("execution-first: none always passes", () => {
  const ok = evaluateCheckDeterministic("anything at all", { type: "none" });
  expect(ok).toBe(true);
});