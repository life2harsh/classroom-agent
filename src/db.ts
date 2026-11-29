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
