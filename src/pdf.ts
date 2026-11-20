import { cfg } from "./auth";
import { profile } from "./draft";
import type { Result } from "./run";
import { summary } from "./nodered";
import { strip } from "./strip";
import { typst } from "./env";

const tpl = `#let d = json("result.json")
#let m = json("meta.json")
#set page(margin: 2cm, numbering: "1")
#set text(size: 10.5pt)
#show raw.where(block: true): set text(size: 8.5pt)
#show raw.where(block: true): set block(fill: luma(245), inset: 8pt, radius: 3pt, width: 100%)
#align(center)[#text(16pt, weight: "bold")[#m.course] \\ #text(13pt)[#m.title]]
#v(4pt)
#align(center)[#m.name #h(1em) | #h(1em) #m.roll #h(1em) | #h(1em) Batch #m.batch]
#line(length: 100%)
#for i in d.items [
  #block(breakable: true)[
    *Q#i.n.* #i.question.replace(regex("^\\s*Q?\\.?\\s*" + i.n + "[.):]?\\s*"), "")
    #raw(i.code, lang: if i.lang == "nodered" { "js" } else if i.lang == "android" { "java" } else { i.lang }, block: true)
    _Output_
    #raw(i.out, block: true)
    #let shots = i.at("shots", default: ())
    #if i.lang == "android" { grid(columns: 4, gutter: 8pt, ..shots.map(s => image(s, width: 100%))) } else { for s in shots [#image(s, width: 100%)] }
  ]
  #v(6pt)
]
`;

const appCode = (code: string) => code.split(/^(?==== )/m).filter(f => !/^=== (res\/values\/|build\.deps)/.test(f)).join("");

const tidy = (s: string, max = 60) => {
  const l = s.trimEnd().split("\n");
  return l.length > max ? [...l.slice(0, max), `... (${l.length - max} more lines)`].join("\n") : l.join("\n");
};

export async function pdf(id: string, course: string, title: string) {
  const dir = `${cfg}/runs/${id}`;
  const r: { lang: string; items: Result[] } = await Bun.file(`${dir}/result.json`).json();
  r.items.forEach(i => ((i.out = tidy(i.out)), (i.lang ??= r.lang), (i.code = i.lang === "nodered" ? summary(i.code) : strip(i.lang === "android" ? appCode(i.code) : i.code, i.lang))));
  await Bun.write(`${dir}/result.json`, JSON.stringify(r));
  await Bun.write(`${dir}/meta.json`, JSON.stringify({ ...profile, course, title }));
  await Bun.write(`${dir}/doc.typ`, tpl);
  const out = `${dir}/${title.replace(/[^\w-]+/g, "_")}_${profile.roll}.pdf`;
  await typst(dir, "doc.typ", out.slice(dir.length + 1));
  return out;
}

if (import.meta.main) console.log(await pdf(process.argv[2]!, process.argv[3] ?? "Lab", process.argv[4] ?? "Assignment"));
