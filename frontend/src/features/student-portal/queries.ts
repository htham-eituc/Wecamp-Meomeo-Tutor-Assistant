import { useServerQuery } from "../../hooks/use-server-query";
import { getStudentBills, listStudentClasses, listStudentSessions } from "./student-portal-service";

export const useStudentClasses = () => useServerQuery(["student-classes"], () => listStudentClasses());
export const useStudentSessions = (classId?: string, from?: string, enabled = true) =>
  useServerQuery(["student-sessions", classId ?? null, from ?? null], () => listStudentSessions(classId, from), { enabled, staleTime: 30_000 });
export const useStudentBills = (classId?: string, enabled = true) =>
  useServerQuery(["student-bills", classId ?? null], () => getStudentBills(classId), { enabled, staleTime: 30_000 });
