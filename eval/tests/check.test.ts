import { test, expect } from "bun:test";
import { checkDeterministic } from "../../src/run";

const mk = (lang: string, code: string, out: string, ok: boolean) => ({
  n: "1",
  lang,
  code,
  question: "test question",
  file: "test.py",
  args: "",
  stdin: "",
  out,
  ok,
});

test("execution-first: failed execution is flagged", () => {
  const result = checkDeterministic(mk("c", "#include <stdio.h>\nint main(){return 1;}", "compile error", false));
  expect(result.ok).toBe(false);
});

test("execution-first: C arithmetic with all output lines passes", () => {
  const result = checkDeterministic(mk("c", "printf(\"sum: %d\\ndifference: %d\\nproduct: %d\\nquotient: %d\\n\", sum, diff, prod, quot);", "sum: 5\ndifference: 1\nproduct: 6\nquotient: 0\n", true));
  expect(result.ok).toBe(true);
});

test("execution-first: C arithmetic missing output lines fails", () => {
  const result = checkDeterministic(mk("c", "printf(\"sum: %d\\n\", sum);", "sum: 5\n", true));
  expect(result.ok).toBe(false);
});

test("execution-first: C temperature numeric output passes", () => {
  const result = checkDeterministic(mk("c", "printf(\"%.1f\\n\", fahrenheit);", "212.0", true));
  expect(result.ok).toBe(true);
});

test("execution-first: C temperature non-numeric output fails", () => {
  const result = checkDeterministic(mk("c", "printf(\"hello\\n\");", "hello", true));
  expect(result.ok).toBe(false);
});

test("execution-first: Python service with output passes", () => {
  const result = checkDeterministic(mk("python", "server.serve_forever()", "server running on port 8080", true));
  expect(result.ok).toBe(true);
});

test("execution-first: Python service without output fails", () => {
  const result = checkDeterministic(mk("python", "pass", "", true));
  expect(result.ok).toBe(false);
});

test("execution-first: Python quadratic with Root output passes", () => {
  const result = checkDeterministic(mk("python", "print(f\"Root 1: {r1}\")", "Root 1: 2.0\nRoot 2: -3.0", true));
  expect(result.ok).toBe(true);
});

test("execution-first: Python quadratic without Root output fails", () => {
  const result = checkDeterministic(mk("python", "print(\"done\")", "done", true));
  expect(result.ok).toBe(false);
});

test("execution-first: Python prime numbers one per line passes", () => {
  const result = checkDeterministic(mk("python", "print(2); print(3); print(5)", "2\n3\n5", true));
  expect(result.ok).toBe(true);
});

test("execution-first: Python prime numbers non-numeric fails", () => {
  const result = checkDeterministic(mk("python", "print(\"hello\")", "hello\nworld", true));
  expect(result.ok).toBe(false);
});

test("execution-first: Tcl file check passes", () => {
  const result = checkDeterministic(mk("tcl", "puts \"File exists: /tmp/test\"", "File exists: /tmp/test", true));
  expect(result.ok).toBe(true);
});

test("execution-first: Node-RED started flows passes", () => {
  const result = checkDeterministic(mk("nodered", "[{...}]", "Server now running\nStarted flows", true));
  expect(result.ok).toBe(true);
});

test("execution-first: Node-RED not started fails", () => {
  const result = checkDeterministic(mk("nodered", "[{...}]", "Error: port in use", true));
  expect(result.ok).toBe(false);
});
