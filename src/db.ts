import { Database } from "bun:sqlite";
import { cfg } from "./auth";

let _db: Database | null = null;

function initDb(): Database {
  if (!_db) {
    const path = process.env.FORCE_TEST_DB || `${cfg}/agent.db`;
    _db = new Database(path, { create: true });
    _db.run("pragma journal_mode = wal");
    _db.run(`create table if not exists courses (id text primary key, name text, tracked int default 0)`);
    _db.run(`create table if not exists work (
      id text primary key, course text, sub text, title text, due text, late int,
      link text, brief text, lang text, status text default 'new', pdf text, seen int default (unixepoch()))`);
    for (const [t, c] of [["work", "file text"], ["courses", "posted int"], ["courses", "done int"], ["courses", "overdue int"]])
      if (!_db.query("select 1 from pragma_table_info(?) where name = ?").get(t!, c!.split(" ")[0]!)) _db.run(`alter table ${t} add column ${c}`);
    _db.run(`create table if not exists model_eval (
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
  }
  return _db;
}

export const db = new Proxy({} as Database, {
  get(target, prop: keyof Database) {
    const instance = initDb();
    const value = instance[prop];
    return typeof value === "function" ? value.bind(instance) : value;
  }
});
