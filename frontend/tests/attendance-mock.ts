import { statuses, readOnly, supportsPrepaid, type Lesson, type Participant, type Draft } from "../src/features/attendance/rules";
import type { ClassOption } from "../src/features/attendance/service";
export function consumes(l: Lesson, p: Participant) {
  return (
    supportsPrepaid(l) &&
    (p.prepaid ?? 0) > 0 &&
    !l.includedFor &&
    l.status === "Completed" &&
    p.mark === "Present"
  );
}
// Mock per-lesson eligibility only. Fixed fees are assessed separately.
export function billable(l: Lesson, p: Participant) {
  if (l.status !== "Completed" || l.includedFor || p.mark === "Pending" || consumes(l, p)) return false;
  switch (l.policy) {
    case "FIXED_MONTHLY":
    case "FIXED_COURSE_FEE":
    case "ONE_TIME_WORKSHOP_FEE":
      return false;
    case "PER_ATTENDED_SESSION":
      return p.mark === "Present";
    case "PER_SESSION":
      return p.mark === "Present" || p.mark === "No-show";
    default:
      return true;
  }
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
  return { ...l, roster, status: d.delivered ? "Completed" : l.status, revision: String(Number(l.revision) + 1) };
}

export function mockService(
  initial: Lesson[],
  failOnce = "",
  delay = 250,
  classes: ClassOption[] = Array.from(
    new Map(initial.map((l) => [l.classId, l.name])),
    ([id, name]) => ({ id, name }),
  ),
) {
  const history = [initial];
  const wait = () => new Promise((resolve) => setTimeout(resolve, delay));
  return {
    classes: async () => classes,
    async detail(id: string) {
      return history.at(-1)!.find(l => l.id === id);
    },
    async list() {
      await wait();
      return history[history.length - 1];
    },
    async save(lesson: Lesson, draft: Draft) {
      await wait();
      const current = history[history.length - 1];
      const saved = current.find((l) => l.id === lesson.id);
      if (!saved || saved.revision !== lesson.revision)
        throw Error("Attendance changed. Reopen this lesson.");
      if (saved.id === failOnce) {
        failOnce = "";
        throw Error("Could not save attendance. Your changes are still here.");
      }
      const updated = apply(saved, draft, new Date());
      // Adjust the remaining credits on other open occurrences only. Never
      // re-price saved history or consume a credit twice on a repeated save.
      const changes = new Map<string, number>();
      saved.roster.forEach((p, i) => {
        const delta = Number(consumes(saved, p)) - Number(consumes(updated, updated.roster[i]));
        if (delta) changes.set(p.enrollmentId, delta);
      });
      const next = current.map((l) => {
        if (l === saved) return updated;
        if (
          l.status === "Canceled" ||
          l.includedFor ||
          !l.roster.some((p) => changes.has(p.enrollmentId))
        )
          return l;
        return {
          ...l,
          roster: l.roster.map((p) =>
            p.prepaid === undefined ||
            (l.status === "Completed" && p.mark === "Present" && !consumes(l, p))
              ? p
              : {
                  ...p,
                  prepaid: Math.max(
                    Number(consumes(l, p)),
                    p.prepaid + (changes.get(p.enrollmentId) ?? 0),
                  ),
                },
          ),
        };
      });
      history.push(next);
      return updated;
    },
  };
}
