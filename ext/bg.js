const conf = () => chrome.storage.local.get({ server: "", token: "" });
const hdr = t => (t ? { authorization: `Bearer ${t}` } : {});
let run = { busy: false, items: {} };
const save = () => chrome.storage.session.set({ run });

function submitOne(payloads) {
  const at = window.WIZ_global_data?.SNlM0e;
  const uid = String(window.WIZ_global_data?.x3UoP ?? "").match(/\["(\d+)"/)?.[1];
  const acct = location.pathname.match(/^\/u\/(\d+)/)?.[1] ?? "0";
  if (!at || !uid) return { ok: false, err: "Classroom tab is not signed in. Open it, sign in, retry." };
  const why = c => ({ 5: "Drive file not found (still indexing). Retry in a minute.", 7: "PDF is locked to another submission. Redo + approve it again." })[c] ?? `Classroom rejected it (code ${c ?? "?"}).`;
  const call = async (p, n = 0) => {
    const url = `/u/${acct}/_/ClassroomUi/data/batchexecute?rpcids=CVt8yf&source-path=%2F&hl=en&_reqid=${Math.floor(Math.random() * 1e6)}&rt=c`;
    const body = new URLSearchParams({ "f.req": JSON.stringify([[["CVt8yf", p.replace(/UID/g, uid), null, "generic"]]]), at });
    const res = await fetch(url, { method: "POST", headers: { "x-same-domain": "1" }, body });
    if (!res.ok) throw new Error(`Classroom HTTP ${res.status}. Reload the Classroom tab and retry.`);
    const line = (await res.text()).split("\n").find(l => l.startsWith('[["wrb.fr"'));
    const f = JSON.parse(line ?? "[[]]")[0];
    if (f[5]?.[0] === 5 && n < 6) return new Promise(r => setTimeout(r, 5000)).then(() => call(p, n + 1));
    if (f[2] == null) throw new Error(why(f[5]?.[0]));
  };
  return (async () => {
    try { for (const p of payloads) await call(p); return { ok: true }; }
    catch (e) { return { ok: false, err: e.message }; }
  })();
}

async function classroomTab() {
  const [t] = await chrome.tabs.query({ url: "https://classroom.google.com/*" });
  if (t?.status === "complete") return t;
  const tab = t ?? await chrome.tabs.create({ url: "https://classroom.google.com/", active: false });
  await new Promise(r => chrome.tabs.onUpdated.addListener(function f(id, i) { if (id === tab.id && i.status === "complete") { chrome.tabs.onUpdated.removeListener(f); r(); } }));
  return tab;
}

async function submit(queue) {
  if (run.busy) return;
  run = { busy: true, items: Object.fromEntries(queue.map(q => [q.id, { title: q.title, course: q.course, state: "waiting" }])) };
  save();
  const { server, token } = await conf();
  const tab = await classroomTab();
  for (const q of queue) {
    run.items[q.id].state = "submitting";
    save();
    let r;
    try { [{ result: r }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", func: submitOne, args: [q.payloads] }); }
    catch (e) { r = { ok: false, err: e.message }; }
    await fetch(`${server}/done`, { method: "POST", headers: { "content-type": "application/json", ...hdr(token) }, body: JSON.stringify({ id: q.id, ...r }) }).catch(() => {});
    Object.assign(run.items[q.id], { state: r.ok ? "done" : "failed", err: r.err });
    save();
  }
  run.busy = false;
  save();
  const bad = Object.values(run.items).filter(i => i.state === "failed").length;
  chrome.action.setBadgeBackgroundColor({ color: bad ? "#dc2626" : "#16a34a" });
  chrome.action.setBadgeText({ text: bad ? "!" : "✓" });
}

chrome.runtime.onMessage.addListener((m, _, reply) => {
  if (m.submit) submit(m.submit);
  if (m.clear) { run = { busy: false, items: {} }; save(); chrome.action.setBadgeText({ text: "" }); }
  reply(true);
});
