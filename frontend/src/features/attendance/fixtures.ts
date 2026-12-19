import { addDays, toISO } from "../../lib/date";
import { eligible, type Lesson, type Mark, type Participant } from "./rules";

export function fixtures(now: Date) {
  const day = (n: number) => toISO(addDays(now, n));
  const names = ["Mai Nguyen", "Leo Tran", "Linh Pham", "Oliver Le", "Sofia Vu", "Theo Ho"];
  function lesson(
    id: string,
    name: string,
    time: string,
    kind: Lesson["kind"],
    policy: Lesson["policy"],
    marks: Mark[],
    status: Lesson["status"] = "Scheduled",
    offset = 0,
  ): Lesson {
    // Keep pre-marked fixtures and practice scenarios available before their usual time.
    const earlier =
      ["course", "workshop", "speaking", "included", "piano"].includes(id) &&
      now.getHours() < Number(time.slice(0, 2));
    const date = day(earlier ? -1 : offset);
    const classId = name.toLowerCase().replaceAll(" ", "-");
    const roster: Participant[] = marks.map((mark, i) => ({
      id: id + "-" + i,
      studentId: "student-" + i,
      enrollmentId: classId + "-" + i,
      name: names[i],
      start: day(-30),
      confirmed: kind === "Flexible Private",
      mark,
    }));
    return { id, classId, name, date, time, kind, policy, status, roster, revision: 0 };
  }
  const group = lesson("english", "English A1", "08:00", "Fixed Group", "Per attended session", [
    "Pending",
    "Pending",
    "Pending",
    "Pending",
  ]);
  const course = lesson("course", "Academic writing", "09:00", "Fixed Course", "Fixed fee", [
    "Present",
    "Absent",
    "Pending",
    "Pending",
    "Pending",
    "Pending",
  ]);
  const workshop = lesson(
    "workshop",
    "Creative workshop",
    "10:00",
    "Workshop",
    "Fixed fee",
    ["Present", "Absent", "Absent", "Pending", "Pending", "Pending"],
    "Completed",
  );
  for (const l of [course, workshop]) {
    l.roster[0].end = l.date;
    l.roster[1].start = l.date;
    l.roster[4].end = day(-2);
    l.roster[5].start = day(1);
  }
  const privateClass = lesson(
    "speaking",
    "IELTS speaking",
    "11:00",
    "Flexible Private",
    "Per booked session",
    ["Present"],
    "Completed",
  );
  privateClass.roster[0].prepaid = true;
  const original = lesson(
    "original",
    "IELTS speaking",
    "11:00",
    "Flexible Private",
    "Per booked session",
    ["Absent"],
    "Completed",
    -2,
  );
  original.roster[0].linkedMakeUp = "included";
  const included = lesson(
    "included",
    "IELTS speaking",
    "12:00",
    "Flexible Private",
    "Per booked session",
    ["Pending"],
  );
  included.includedFor = original.roster[0].id;
  included.roster[0].prepaid = true;
  workshop.roster[1].linkedMakeUp = "workshop-extra";
  const extra = lesson(
    "workshop-extra",
    "Creative workshop",
    "15:00",
    "Workshop",
    "Fixed fee",
    ["Pending"],
    "Scheduled",
    1,
  );
  extra.roster = [{ ...workshop.roster[1], id: "extra-1", linkedMakeUp: undefined, mark: "Pending" }];
  extra.includedFor = workshop.roster[1].id;
  const retry = lesson("piano", "Piano practice", "13:00", "Fixed Private", "Hourly", ["Pending"]);
  const previous = lesson(
    "yesterday",
    "English A1",
    "08:00",
    "Fixed Group",
    "Per attended session",
    ["Pending", "Pending", "Pending"],
    "Scheduled",
    -1,
  );
  const early = lesson(
    "early",
    "Conversation club",
    now.getHours() < 7 ? "00:00" : "07:00",
    "Fixed Group",
    "Per scheduled session",
    ["Pending", "Pending"],
  );
  return [
    early,
    group,
    course,
    workshop,
    privateClass,
    included,
    retry,
    lesson("math", "Algebra", "14:00", "Fixed Group", "Per scheduled session", ["Pending"], "Canceled"),
    lesson("empty", "Study group", "15:00", "Fixed Group", "Fixed fee", []),
    previous,
    original,
    lesson(
      "next",
      "English A1",
      "08:00",
      "Fixed Group",
      "Per attended session",
      ["Pending", "Pending"],
      "Scheduled",
      1,
    ),
    extra,
  ]
    .sort((a, b) => a.time.localeCompare(b.time))
    .map((l) => ({ ...l, roster: l.roster.filter((p) => eligible(l, p)) }));
}
