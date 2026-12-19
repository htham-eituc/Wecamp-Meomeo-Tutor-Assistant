export const statuses = ["Pending", "Present", "Absent", "No-show"] as const;
export type Mark = (typeof statuses)[number];
export type Participant = {
  id: string;
  studentId: string;
  enrollmentId: string;
  name: string;
  start: string;
  end?: string;
  confirmed?: boolean;
  mark: Mark;
  linkedMakeUp?: string;
  prepaid?: boolean;
};
export type Lesson = {
  id: string;
  classId: string;
  name: string;
  date: string;
  time: string;
  kind: "Fixed Group" | "Fixed Private" | "Flexible Private" | "Fixed Course" | "Workshop";
  policy:
    "Hourly" | "Per booked session" | "Per scheduled session" | "Per attended session" | "Fixed fee";
  status: "Scheduled" | "Completed" | "Canceled";
  includedFor?: string;
  roster: Participant[];
  revision: number;
};
export type Draft = { marks: Record<string, Mark>; delivered: boolean };
export function draftFor(l: Lesson): Draft {
  return {
    marks: Object.fromEntries(l.roster.map((p) => [p.id, p.mark])),
    delivered: l.status === "Completed",
  };
}
export function eligible(l: Lesson, p: Participant) {
  return l.kind === "Flexible Private"
    ? p.confirmed === true
    : p.start <= l.date && (!p.end || l.date <= p.end);
}
export function readOnly(l: Lesson, now: Date) {
  if (l.status === "Canceled") return "Canceled lessons cannot be marked.";
  if (new Date(l.date + "T" + l.time) > now) return "Attendance opens when the lesson starts.";
  if (!l.roster.length) return "No eligible students for this lesson.";
}
export function consumes(l: Lesson, p: Participant) {
  return (
    l.kind === "Flexible Private" &&
    !!p.prepaid &&
    !l.includedFor &&
    l.status === "Completed" &&
    p.mark === "Present"
  );
}
// Provisional post-paid policy labels, independent of UC12.
export const noShowPolicy: Record<Lesson["policy"], string> = {
  Hourly: "Billable if delivered",
  "Per booked session": "Billable if delivered",
  "Per scheduled session": "Billable if delivered",
  "Per attended session": "No attendance charge",
  "Fixed fee": "Fee unchanged",
};
export function handoff(l: Lesson, p: Participant) {
  if (l.status !== "Completed" || p.mark !== "Absent" || p.linkedMakeUp) return;
  return {
    lessonId: l.id,
    classId: l.classId,
    participantId: p.id,
    studentId: p.studentId,
    enrollmentId: p.enrollmentId,
  };
}
export function apply(l: Lesson, d: Draft, now: Date): Lesson {
  const reason = readOnly(l, now);
  if (reason) throw Error(reason);
  const roster = l.roster.map((p) => {
    const mark = d.marks[p.id];
    if (!statuses.includes(mark)) throw Error("Select a status for each student.");
    if (p.linkedMakeUp && mark !== p.mark) throw Error("This absence already has a make-up.");
    return { ...p, mark };
  });
  return { ...l, roster, status: d.delivered ? "Completed" : l.status, revision: l.revision + 1 };
}
