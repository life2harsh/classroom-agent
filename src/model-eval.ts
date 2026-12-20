import { Database } from "bun:sqlite";
import { cfg } from "./auth";

export const db = new Database(`${cfg}/agent.db`, { create: true });
db.run("pragma journal_mode = wal");
db.run(`create table if not exists courses (id text primary key, name text, tracked int default 0)`);
db.run(`create table if not exists work (
  id text primary key, course text, sub text, title text, due text, late int,
  link text, brief text, lang text, status text default 'new', pdf text, seen int default (unixepoch()))`);
for (const [t, c] of [["work", "file text"], ["courses", "posted int"], ["courses", "done int"], ["courses", "overdue int"]])
  if (!db.query("select 1 from pragma_table_info(?) where name = ?").get(t!, c!.split(" ")[0]!)) db.run(`alter table ${t} add column ${c}`);
db.run(`create table if not exists model_eval (
  model text not null,
  provider text not null,
  pass_rate real not null,
  total_briefs int not null,
  passed_briefs int not null,
  average_fix_iterations real not null,
  total_time_ms int not null,
  peak_ram_mb int not null,
  updated_at int not null,
  primary key (model, provider)
)`);

export type ModelEvalRecord = {
  model: string;
  provider: string;
  passRate: number;
  totalBriefs: number;
  passedBriefs: number;
  averageFixIterations: number;
  totalTimeMs: number;
  peakRAMMb: number;
  updatedAt: number;
};

export function evalThreshold(): number {
  const v = process.env.EVAL_THRESHOLD;
  if (!v) return 70;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100) return 70;
  return n;
}

export function storeModelEval(record: ModelEvalRecord): void {
  if (!Number.isFinite(record.passRate) || record.passRate < 0 || record.passRate > 100) return;
  if (!Number.isFinite(record.totalBriefs) || record.totalBriefs <= 0) return;
  if (!Number.isFinite(record.passedBriefs) || record.passedBriefs < 0 || record.passedBriefs > record.totalBriefs) return;
  if (!Number.isFinite(record.averageFixIterations) || record.averageFixIterations < 0) return;
  if (!Number.isFinite(record.totalTimeMs) || record.totalTimeMs < 0) return;
  if (!Number.isFinite(record.peakRAMMb) || record.peakRAMMb < 0) return;
  if (!Number.isFinite(record.updatedAt) || record.updatedAt <= 0) return;

  db.run(
    `insert into model_eval (model, provider, pass_rate, total_briefs, passed_briefs,
       average_fix_iterations, total_time_ms, peak_ram_mb, updated_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?)
     on conflict(model, provider) do update set
       pass_rate = excluded.pass_rate,
       total_briefs = excluded.total_briefs,
       passed_briefs = excluded.passed_briefs,
       average_fix_iterations = excluded.average_fix_iterations,
       total_time_ms = excluded.total_time_ms,
       peak_ram_mb = excluded.peak_ram_mb,
       updated_at = excluded.updated_at`,
    [
      record.model, record.provider, record.passRate, record.totalBriefs,
      record.passedBriefs, record.averageFixIterations, record.totalTimeMs,
      record.peakRAMMb, record.updatedAt,
    ],
  );
}

export function getModelEval(model: string, provider: string): ModelEvalRecord | null {
  const row = db.query<ModelEvalRecord & { updated_at: number }, [string, string]>(
    "select model, provider, pass_rate as passRate, total_briefs as totalBriefs, passed_briefs as passedBriefs, "
      + "average_fix_iterations as averageFixIterations, total_time_ms as totalTimeMs, peak_ram_mb as peakRAMMb, "
      + "updated_at as updatedAt from model_eval where model = ? and provider = ?"
  ).get(model, provider);
  if (!row) return null;
  return {
    model: row.model,
    provider: row.provider,
    passRate: row.passRate,
    totalBriefs: row.totalBriefs,
    passedBriefs: row.passedBriefs,
    averageFixIterations: row.averageFixIterations,
    totalTimeMs: row.totalTimeMs,
    peakRAMMb: row.peakRAMMb,
    updatedAt: row.updatedAt,
  };
}

export function isModelReliable(model: string, provider: string): boolean {
  if (provider === "gemini") return true;

  const record = getModelEval(model, provider);
  if (!record) return false;
  if (!Number.isFinite(record.passRate) || record.passRate < 0 || record.passRate > 100) return false;
  if (!Number.isFinite(record.totalBriefs) || record.totalBriefs <= 0) return false;
  if (!Number.isFinite(record.passedBriefs) || record.passedBriefs < 0 || record.passedBriefs > record.totalBriefs) return false;
  return record.passRate >= evalThreshold();
}

export function statusForModel(model: string, provider: string, allOk: boolean): string {
  if (!allOk) return "review (unverified)";
  return isModelReliable(model, provider) ? "review" : "review (unverified)";
}