import { addDays, mondayOf, monthLabel, parseISO, toISO } from "../../lib/date";
import { upcoming, type Lesson, type Mark, type Participant } from "./rules";

export type View = "week" | "month";
export type Cell = Mark | "Canceled" | "Upcoming" | "N/A";
export function period(anchor: string, view: View) {
  const date = parseISO(anchor);
  const month = view === "month";
  const first = month ? new Date(date.getFullYear(), date.getMonth(), 1) : mondayOf(date);
  const shift = (n: number) =>
    month ? new Date(first.getFullYear(), first.getMonth() + n, 1) : addDays(first, 7 * n);
  const last = addDays(shift(1), -1);
  const label = month
    ? monthLabel(date, "en")
    : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).formatRange(
        first,
        last,
      );
  return {
    start: toISO(first),
    end: toISO(last),
    label,
    previous: toISO(shift(-1)),
    next: toISO(shift(1)),
  };
}

type Student = Pick<Participant, "name" | "studentId">;

export function compareStudents(a: Student, b: Student) {
  return a.name.localeCompare(b.name) || a.studentId.localeCompare(b.studentId);
}

export function matrix(lessons: Lesson[], classId: string, range: ReturnType<typeof period>, now: Date) {
  const students = new Map<string, string>();
  const columns = lessons
    .filter((l) => l.classId === classId && l.date >= range.start && l.date <= range.end)
    .sort(
      (a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.id.localeCompare(b.id),
    )
    .map((lesson) => {
      // Each occurrence already owns its roster snapshot, including former students.
      const participants = new Map<string, Participant>();
      for (const p of lesson.roster) {
        students.set(p.studentId, p.name);
        participants.set(p.studentId, p);
      }
      const marked = lesson.source?.progress.marked ?? lesson.roster.filter((p) => p.mark !== "Pending").length;
      const blocked =
        lesson.status === "Canceled" ? "Canceled" : upcoming(lesson, now) ? "Upcoming" : undefined;
      function cell(studentId: string): Cell {
        const participant = participants.get(studentId);
        return participant ? (blocked ?? participant.mark) : "N/A";
      }
      return { lesson, marked, blocked, cell };
    });
  return {
    columns,
    students: Array.from(students, ([studentId, name]) => ({ studentId, name })).sort(compareStudents),
  };
}
