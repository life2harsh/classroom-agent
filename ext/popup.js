const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
let cfg = { server: "", token: "" }, queue = [], run = { busy: false, items: {} }, picked = new Set(), signed = false;

const set = (k, state, text) => { $(`d-${k}`).className = `dot ${state}`; $(`t-${k}`).textContent = text; };

async function checkServer() {
  if (!cfg.server) { queue = []; $("settings").hidden = false; return set("srv", "bad", "set URL + token below"); }
  try {
    const r = await fetch(`${cfg.server.replace(/\/$/, "")}/queue`, { headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {} });
    if (r.status === 401) throw new Error("wrong token");
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const fresh = await r.json();
    fresh.filter(q => !queue.some(o => o.id === q.id)).forEach(q => picked.add(q.id));
    queue = fresh;
    set("srv", "ok", `${queue.length} approved`);
  } catch (e) { queue = []; set("srv", "bad", e.message === "Failed to fetch" ? "unreachable" : e.message); }
}

async function checkClassroom() {
  const [tab] = await chrome.tabs.query({ url: "https://classroom.google.com/*" });
  $("open").hidden = !!tab;
  if (!tab) { signed = false; return set("cls", "wait", "no tab open (will open one)"); }
  try {
    const [{ result: p }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN",
      func: () => ({ at: !!window.WIZ_global_data?.SNlM0e, email: window.WIZ_global_data?.oPEP7c ?? "", acct: location.pathname.match(/^\/u\/(\d+)/)?.[1] ?? "0" }) });
    signed = p.at;
    set("cls", p.at ? "ok" : "bad", p.at ? `${p.email || "signed in"} · /u/${p.acct}` : "not signed in");
  } catch { signed = false; set("cls", "wait", "tab loading, refresh"); }
}

function render() {
  const rows = [...queue.map(q => ({ ...q, ...run.items[q.id] })), ...Object.entries(run.items).filter(([id]) => !queue.some(q => q.id === id)).map(([id, i]) => ({ id, ...i }))];
  $("list").innerHTML = rows.map(r => `<div class="item">
    <input type="checkbox" data-id="${r.id}" ${picked.has(r.id) && !r.state ? "checked" : ""} ${r.state || run.busy ? "disabled" : ""}>
    <div><b>${esc(r.title)}</b><small>${esc(r.course ?? "")}</small>${r.err ? `<small class="err">${esc(r.err)}</small>` : ""}</div>
    ${r.state ? `<span class="chip s-${r.state}">${r.state === "done" ? "submitted" : r.state}</span>` : ""}</div>`).join("")
    || `<div class="empty">Nothing approved yet.<br>Approve PDFs in the panel first.</div>`;
  const n = queue.filter(q => picked.has(q.id) && !run.items[q.id]).length;
  $("submit").disabled = run.busy || !n;
  $("submit").textContent = run.busy ? "Submitting…" : `Submit ${n || ""} to Classroom`;
  $("clear").hidden = run.busy || !Object.keys(run.items).length;
  $("hint").textContent = run.busy ? "You can close this popup. It keeps going in the background." : signed || !queue.length ? "" : "Make sure the Classroom tab is the account you submit from.";
}

const refresh = async () => { await Promise.all([checkServer(), checkClassroom()]); render(); };

$("list").addEventListener("change", e => { const id = e.target.dataset.id; e.target.checked ? picked.add(id) : picked.delete(id); render(); });
$("submit").onclick = () => chrome.runtime.sendMessage({ submit: queue.filter(q => picked.has(q.id) && !run.items[q.id]) });
$("refresh").onclick = refresh;
$("clear").onclick = () => chrome.runtime.sendMessage({ clear: true });
$("gear").onclick = () => ($("settings").hidden = !$("settings").hidden);
$("open").onclick = () => chrome.tabs.create({ url: "https://classroom.google.com/" });
$("panel").onclick = () => cfg.server && chrome.tabs.create({ url: `${cfg.server.replace(/\/$/, "")}/#t=${cfg.token}` });
$("save").onclick = async () => {
  cfg = { server: $("server").value.trim(), token: $("token").value.trim() };
  await chrome.storage.local.set(cfg);
  $("settings").hidden = true;
  refresh();
};
chrome.storage.session.onChanged.addListener(c => { if (c.run) { run = c.run.newValue ?? { busy: false, items: {} }; if (!run.busy) checkServer().then(render); else render(); } });

(async () => {
  cfg = await chrome.storage.local.get({ server: "", token: "" });
  run = (await chrome.storage.session.get({ run })).run;
  $("server").value = cfg.server;
  $("token").value = cfg.token;
  refresh();
})();
