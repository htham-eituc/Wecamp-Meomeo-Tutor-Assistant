/** Where the Messages screen opens the group thread of a class. */
export function classChatPath(role: "TUTOR" | "STUDENT", classId: string): string {
  const base = role === "TUTOR" ? "/tutor/messages" : "/student/messages";
  return `${base}?class=${encodeURIComponent(classId)}`;
}
