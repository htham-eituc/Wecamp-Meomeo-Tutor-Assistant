import { fixtures } from "./fixtures";
import { apply, type Lesson, type Draft } from "./rules";
export interface AttendanceService {
  list(): Promise<Lesson[]>;
  save(lesson: Lesson, draft: Draft): Promise<Lesson>;
}
export function mockService(initial: Lesson[], failOnce = "", delay = 250) {
  const history = [initial];
  const wait = () => new Promise((resolve) => setTimeout(resolve, delay));
  return {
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
      history.push(current.map((l) => (l === saved ? updated : l)));
      return updated;
    },
  };
}
const sessions = new Map<string, AttendanceService>();
export function attendanceFor(user: string) {
  let service = sessions.get(user);
  if (!service) {
    service = mockService(fixtures(new Date()), import.meta.env.DEV ? "piano" : "");
    sessions.set(user, service);
  }
  return service;
}
