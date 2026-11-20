import { cfg } from "./auth";

export type Session = { cookie: string; at: string; userId: string; acctIndex: number };

const ATTACH = `[[3],[[[UID,[CWID,[CID]]],[[UID,[CWID,[CID]]],null,null,null,[[null,null,"FILEID",2,"application/pdf",null,null,1,null,null,null,null,null,null,[null,2],null,null,CLID,null,null,1]]],[null,1]]],[null,1,null,1,1,null,1,1,1,null,null,null,1,null,[1],null,null,null,1,1,1,null,null,null,[[1,1]],[[1,1]],[1,[[1,1,[],[null,1,1]],1,1,1]],null,null,null,null,1]]`;
const TURNIN = `[[3],[[[UID,[CWID,[CID]]],[[UID,[CWID,[CID]]],null,null,null,null,2,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,1],[1,null,null,null,null,null,null,null,null,null,null,null,1]]],[null,1,null,1,1,null,1,1,1,null,null,null,1,null,[1],null,null,null,1,1,1,null,null,null,[[1,1]],[[1,1]],[1,[[1,1,[],[null,1,1]],1,1,1]],null,null,null,null,1]]`;

const fill = (t: string, v: Record<string, string>) =>
  t.replace(/UID/g, v.uid!).replace(/CWID/g, v.cwid!).replace(/CID/g, v.cid!).replace(/FILEID/g, v.fileId ?? "").replace(/CLID/g, v.clid ?? "");

async function call(s: Session, payload: string) {
  const reqid = Math.floor(Math.random() * 1e6);
  const url = `https://classroom.google.com/u/${s.acctIndex}/_/ClassroomUi/data/batchexecute?rpcids=CVt8yf&source-path=%2F&f.sid=&bl=&hl=en&_reqid=${reqid}&rt=c`;
  const body = new URLSearchParams({ "f.req": JSON.stringify([[["CVt8yf", payload, null, "generic"]]]), at: s.at });
  const r = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
      cookie: s.cookie, origin: "https://classroom.google.com",
      referer: `https://classroom.google.com/u/${s.acctIndex}/`, "x-same-domain": "1",
    },
    body,
  });
  const text = await r.text();
  if (r.status === 401 || r.status === 403) throw new Error(`auth ${r.status} — session expired`);
  const line = text.split("\n").find(l => l.startsWith('[["wrb.fr"'));
  if (!line) throw new Error(`no wrb.fr in response (status ${r.status}): ${text.slice(0, 200)}`);
  const frame = JSON.parse(line)[0];
  if (frame[2] == null) throw new Error(`rejected (code ${JSON.stringify(frame[5])}) — session stale or invalid`);
  return JSON.parse(frame[2]);
}

export const payloads = (courseId: string, courseWorkId: string, fileId: string, uid = "UID") => {
  const v = { uid, cwid: courseWorkId, cid: courseId, fileId, clid: String(-Math.floor(Math.random() * 9e9 + 1e9)) };
  return [fill(ATTACH, v), fill(TURNIN, v)];
};

export async function rpcSubmit(s: Session, courseId: string, courseWorkId: string, fileId: string) {
  for (const p of payloads(courseId, courseWorkId, fileId, s.userId)) await call(s, p);
  return { state: "TURNED_IN", fileId };
}

export const loadSession = () => Bun.file(`${cfg}/session.json`).json() as Promise<Session>;
