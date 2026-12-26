import { addDays, mondayOf, toISO } from "../../lib/date";
import { eligible, type Lesson, type Mark, type Participant } from "./rules";

export const CLASS_NAMES = {
  "english-b2": "English B2",
  "english-a1": "English A1",
  writing: "Academic writing",
  workshop: "Creative workshop",
  speaking: "IELTS speaking",
  piano: "Piano practice",
  club: "Conversation club",
  algebra: "Algebra",
  study: "Study group",
  biology: "Biology",
} as const;

export function fixtures(now: Date) {
  const day = (n: number) => toISO(addDays(now, n));
  const names = [
    "Mai Nguyen",
    "Leo Tran",
    "Linh Pham",
    "Oliver Le",
    "Sofia Vu",
    "Theo Ho",
    "Hana Do",
    "James Phan",
    "Mia Dang",
    "An Bui",
    "Nora Lam",
    "Alex Huynh",
  ];
  function lesson(
    id: string,
    classId: keyof typeof CLASS_NAMES,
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
    const name = CLASS_NAMES[classId];
    const roster: Participant[] = marks.map((mark, i) => ({
      id: id + "-" + i,
      studentId: "student-" + i,
      enrollmentId: classId + "-" + i,
      name: names[i],
      start: day(-30),
      confirmed: kind === "Flexible Private",
      mark,
    }));
    return { id, classId, name, date, time, kind, policy, status, roster, revision: "0" };
  }
  const group = lesson("english", "english-a1", "08:00", "Fixed Group", "PER_ATTENDED_SESSION", [
    "Pending",
    "Pending",
    "Pending",
    "Pending",
  ]);
  const course = lesson("course", "writing", "09:00", "Fixed Course", "FIXED_COURSE_FEE", [
    "Present",
    "Absent",
    "Pending",
    "Pending",
    "Pending",
    "Pending",
  ]);
  const workshop = lesson(
    "workshop",
    "workshop",
    "10:00",
    "Workshop",
    "ONE_TIME_WORKSHOP_FEE",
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
    "speaking",
    "11:00",
    "Flexible Private",
    "PER_BOOKED_SESSION",
    ["Present"],
    "Completed",
  );
  privateClass.roster[0].prepaid = 1;
  const original = lesson(
    "original",
    "speaking",
    "11:00",
    "Flexible Private",
    "PER_BOOKED_SESSION",
    ["Absent"],
    "Completed",
    -2,
  );
  original.roster[0].linkedMakeUp = "included";
  const included = lesson("included", "speaking", "12:00", "Flexible Private", "PER_BOOKED_SESSION", [
    "Pending",
  ]);
  included.includedFor = original.roster[0].id;
  included.roster[0].prepaid = 1;
  const retry = lesson("piano", "piano", "13:00", "Fixed Private", "PER_SESSION", ["Pending"]);
  retry.roster[0].prepaid = 1;
  const absence = lesson(
    "absence",
    "piano",
    "13:00",
    "Fixed Private",
    "PER_SESSION",
    ["Absent"],
    "Completed",
    -2,
  );
  absence.roster[0].prepaid = 1;
  const unbooked = lesson("unbooked", "speaking", "16:00", "Flexible Private", "PER_BOOKED_SESSION", [
    "Pending",
  ]);
  unbooked.roster[0].confirmed = false;
  const later = lesson(
    "piano-follow-up",
    "piano",
    "13:00",
    "Fixed Private",
    "PER_SESSION",
    ["Pending"],
    "Scheduled",
    2,
  );
  later.roster[0].prepaid = 1;
  const previous = lesson(
    "yesterday",
    "english-a1",
    "08:00",
    "Fixed Group",
    "PER_ATTENDED_SESSION",
    ["Pending", "Pending", "Pending"],
    "Scheduled",
    -1,
  );
  const early = lesson(
    "early",
    "club",
    now.getHours() < 7 ? "00:00" : "07:00",
    "Fixed Group",
    "PER_SCHEDULED_SESSION",
    ["Pending", "Pending"],
  );
  // Date-relative series with two distinct Wednesday sessions and a changing roster.
  const week = mondayOf(now);
  const series: Lesson[] = [];
  for (let n = -4; n <= 4; n++) {
    for (const [index, weekday] of [0, 1, 2, 2, 4, 5].entries()) {
      const date = toISO(addDays(week, n * 7 + weekday));
      const time = index === 3 ? "17:00" : "09:30";
      const id = "b2-" + date + "-" + time.replace(":", "");
      const started = new Date(date + "T" + time) <= now;
      const status =
        index === 4 ? "Canceled" : started && (date < day(0) || index === 0) ? "Completed" : "Scheduled";
      const marks = names.map((_, i): Mark => {
        if (!started || status === "Canceled" || (status === "Scheduled" && i > 2)) return "Pending";
        const sample = (i * 5 + index + 4 + n) % 12;
        return sample === 0 ? "Absent" : sample === 4 ? "No-show" : sample === 7 ? "Pending" : "Present";
      });
      const item = lesson(id, "english-b2", time, "Fixed Group", "PER_ATTENDED_SESSION", marks, status);
      item.date = date;
      item.roster.forEach((p, i) => {
        p.start = toISO(addDays(week, i === names.length - 1 ? 2 : -60));
        if (i === names.length - 2) p.end = toISO(addDays(week, 1));
      });
      series.push(item);
    }
  }
  return [
    early,
    group,
    course,
    workshop,
    privateClass,
    included,
    retry,
    absence,
    unbooked,
    later,
    lesson("math", "algebra", "14:00", "Fixed Group", "PER_SCHEDULED_SESSION", ["Pending"], "Canceled"),
    lesson("empty", "study", "15:00", "Fixed Group", "FIXED_MONTHLY", []),
    previous,
    original,
    lesson(
      "next",
      "english-a1",
      "08:00",
      "Fixed Group",
      "PER_ATTENDED_SESSION",
      ["Pending", "Pending"],
      "Scheduled",
      1,
    ),
    ...series,
  ]
    .sort((a, b) => a.time.localeCompare(b.time))
    .map((l) => ({ ...l, roster: l.roster.filter((p) => eligible(l, p)) }));
}
