import { classroom, type classroom_v1 } from "@googleapis/classroom";
import { auth } from "./auth";

type Api = classroom_v1.Classroom;
const open = new Set(["NEW", "CREATED", "RECLAIMED_BY_STUDENT"]);

async function all<T>(get: (pageToken?: string) => Promise<{ data: { nextPageToken?: string | null } }>, key: string) {
  const out: T[] = [];
  let pageToken: string | undefined;
  do {
    const { data } = await get(pageToken);
    out.push(...((data as any)[key] ?? []));
    pageToken = data.nextPageToken ?? undefined;
  } while (pageToken);
  return out;
}

export async function pending(api: Api) {
  const courses = await all<classroom_v1.Schema$Course>(
    pageToken => api.courses.list({ studentId: "me", courseStates: ["ACTIVE"], pageToken }), "courses");
  const rows = await Promise.all(courses.map(async c => {
    const [work, subs] = await Promise.all([
      all<classroom_v1.Schema$CourseWork>(pageToken => api.courses.courseWork.list({ courseId: c.id!, pageToken }), "courseWork"),
      all<classroom_v1.Schema$StudentSubmission>(pageToken =>
        api.courses.courseWork.studentSubmissions.list({ courseId: c.id!, courseWorkId: "-", userId: "me", pageToken }), "studentSubmissions"),
    ]);
    const byId = new Map(work.map(w => [w.id, w]));
    return subs.filter(s => open.has(s.state!) && byId.has(s.courseWorkId)).map(s => {
      const w = byId.get(s.courseWorkId)!;
      return { course: c.name, courseId: c.id, id: w.id, subId: s.id, title: w.title, due: w.dueDate, late: !!s.late, link: w.alternateLink };
    });
  }));
  return rows.flat();
}

if (import.meta.main) {
  const rows = await pending(classroom({ version: "v1", auth: await auth() }));
  console.log(JSON.stringify(rows, null, 1));
  console.error(`${rows.length} pending`);
}
