const hashLangs = new Set(["python", "shell", "tcl"]);

export function strip(code: string, lang: string) {
  const hash = hashLangs.has(lang);
  let out = "", i = 0, q = "";
  while (i < code.length) {
    const c = code[i]!, two = code.slice(i, i + 2);
    if (q) {
      out += c;
      if (c === "\\") out += code[++i] ?? "";
      else if (code.startsWith(q, i)) { out += q.slice(1); i += q.length - 1; q = ""; }
      i++;
    } else if (hash ? code.startsWith('"""', i) || code.startsWith("'''", i) : false) {
      q = code.slice(i, i + 3); out += q; i += 3;
    } else if (c === '"' || c === "'" || (c === "`" && !hash)) {
      q = c; out += c; i++;
    } else if (!hash && two === "//") {
      while (i < code.length && code[i] !== "\n") i++;
    } else if (!hash && two === "/*") {
      const e = code.indexOf("*/", i + 2);
      i = e < 0 ? code.length : e + 2;
    } else if (hash && c === "#" && !(i === 0 && code[1] === "!")) {
      while (i < code.length && code[i] !== "\n") i++;
    } else { out += c; i++; }
  }
  return out.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
}
