import { rm } from "fs/promises";
import { cfg } from "./auth";
import type { Item } from "./draft";
import { profile } from "./draft";
import type { Result } from "./run";
import { summary } from "./nodered";
import { strip } from "./strip";
import { typst } from "./env";

const tpl = (mitex: boolean) => `${mitex ? '#import "@preview/mitex:0.2.8": mitext\n' : ""}#let d = json("result.json")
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
    #if i.at("kind", default: "code") == "text" [
      ${mitex ? '#if i.at("raw", default: false) [#raw(i.body, block: true)] else [#mitext(i.body)]' : '#raw(i.at("body", default: ""), block: true)'}
    ] else [
      #raw(i.code, lang: if i.lang == "nodered" { "js" } else if i.lang == "android" { "java" } else { i.lang }, block: true)
      _Output_
      #raw(i.out, block: true)
      #let shots = i.at("shots", default: ())
      #if i.lang == "android" { grid(columns: 4, gutter: 8pt, ..shots.map(s => image(s, width: 100%))) } else { for s in shots [#image(s, width: 100%)] }
    ]
  ]
  #v(6pt)
]
`;

const appCode = (code: string) => code.split(/^(?==== )/m).filter(f => !/^=== (res\/values\/|build\.deps)/.test(f)).join("");

const tidy = (s: string, max = 60) => {
  const l = s.trimEnd().split("\n");
  return l.length > max ? [...l.slice(0, max), `... (${l.length - max} more lines)`].join("\n") : l.join("\n");
};

const escPct = (s: string) => s.replace(/(^|[^\\])((?:\\\\)*)%/g, "$1$2\\%");
const textOf = (i: Item) => Array.isArray(i.body) ? i.body.join("\n") : i.body ?? "";
const badCtrl = (i: Item) => Array.isArray(i.body) ? i.body.some(l => /[\n\r\t\x08\x0c]/.test(l)) : /[\r\t\x08\x0c]/.test(i.body ?? "");

export async function pdf(id: string, course: string, title: string) {
  const dir = `${cfg}/runs/${id}`;
  const r: { lang: string; items: (Result & { raw?: boolean })[] } = await Bun.file(`${dir}/result.json`).json();
  r.items.forEach(i => i.kind === "text"
    ? ((i.raw = badCtrl(i) || /\\(iftypst|includegraphics|newcommand|renewcommand|providecommand|newenvironment)(?![a-zA-Z])/.test(textOf(i))), (i.body = escPct(textOf(i))))
    : ((i.out = tidy(i.out)), (i.lang ??= r.lang), (i.code = i.lang === "nodered" ? summary(i.code) : strip(i.lang === "android" ? appCode(i.code) : i.code, i.lang))));
  await Bun.write(`${dir}/result.json`, JSON.stringify(r));
  await Bun.write(`${dir}/meta.json`, JSON.stringify({ ...profile, course, title }));
  const useMitex = () => r.items.some(i => i.kind === "text" && !i.raw);
  await Bun.write(`${dir}/doc.typ`, tpl(useMitex()));
  const name = `${title.replace(/[^\w-]+/g, "_")}_${profile.roll}.pdf`, out = `${dir}/${name}`;
  try {
    await typst(dir, "doc.typ", name, useMitex());
  } catch (e) {
    if (!useMitex()) throw e;
    for (let k = 0; k < r.items.length; k++) {
      const i = r.items[k]!;
      if (i.kind !== "text" || i.raw) continue;
      await Bun.write(`${dir}/probe.typ`, `#import "@preview/mitex:0.2.8": mitext\n#let d = json("result.json")\n#mitext(d.items.at(${k}).body)\n`);
      await typst(dir, "probe.typ", "probe.pdf", true).catch(() => (i.raw = true));
    }
    await Promise.all(["probe.typ", "probe.pdf"].map(f => rm(`${dir}/${f}`, { force: true })));
    await Bun.write(`${dir}/result.json`, JSON.stringify(r));
    await Bun.write(`${dir}/doc.typ`, tpl(useMitex()));
    await typst(dir, "doc.typ", name, useMitex()).catch(async () => {
      r.items.forEach(i => { if (i.kind === "text") i.raw = true; });
      await Bun.write(`${dir}/result.json`, JSON.stringify(r));
      await Bun.write(`${dir}/doc.typ`, tpl(false));
      await typst(dir, "doc.typ", name, false);
    });
  }
  return out;
}

if (import.meta.main) console.log(await pdf(process.argv[2]!, process.argv[3] ?? "Lab", process.argv[4] ?? "Assignment"));
