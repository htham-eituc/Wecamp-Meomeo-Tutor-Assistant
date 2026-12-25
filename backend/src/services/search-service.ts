import { fuzzySearch } from "@wecamp/search";
import { prisma } from "../config/prisma.js";
import { ServiceError } from "./service-error.js";

export function searchQuery(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 120) {
    throw new ServiceError(400, "VALIDATION_ERROR", "Enter 1 to 120 characters.");
  }
  return value.trim();
}

export async function globalSearch(tutorId: string, q: unknown, studentId: unknown, db = prisma) {
  const query = searchQuery(q);
  if (studentId !== undefined && (typeof studentId !== "string" ||
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(studentId))) {
    throw new ServiceError(400, "VALIDATION_ERROR", "Invalid studentId.");
  }
  const student = { tutorId, id: studentId };
  const participant = { enrollment: { student } };
  const [students, classes, lessons] = await Promise.all([
    db.student.findMany({
      where: student,
      select: { id: true, fullName: true, status: true, phone: true, parentPhone: true, parentName: true },
      orderBy: { fullName: "asc" },
    }),
    db.class.findMany({
      where: { tutorId, ...(studentId ? { enrollments: { some: { student } } } : {}) },
      select: { id: true, name: true, subject: true, status: true },
      orderBy: { name: "asc" },
    }),
    db.lessonSession.findMany({
      where: { tutorId, class: { tutorId }, ...(studentId ? { participants: { some: participant } } : {}) },
      orderBy: { startsAt: "desc" },
      select: {
        id: true, startsAt: true, topic: true, class: { select: { name: true } },
        participants: {
          where: participant,
          select: { note: true, enrollment: { select: { studentId: true } } },
        },
      },
    }),
  ]);
  const names = new Map(students.map(s => [s.id, s.fullName]));
  const notes = lessons.flatMap(lesson => lesson.participants.flatMap(p => p.note ? [{
    sessionId: lesson.id, startsAt: lesson.startsAt, studentId: p.enrollment.studentId,
    fullName: names.get(p.enrollment.studentId), notes: p.note,
  }] : []));
  const sessions = fuzzySearch(lessons, query, lesson => [
    lesson.class.name, lesson.topic,
    ...lesson.participants.flatMap(p => [names.get(p.enrollment.studentId), p.note]),
  ]);
  return {
    students: fuzzySearch(students, query, s => [s.fullName, s.parentName], s => [s.phone, s.parentPhone])
      .slice(0, 10).map(({ id, fullName, status }) => ({ id, fullName, status })),
    classes: fuzzySearch(classes, query, c => [c.name, c.subject]).slice(0, 10),
    sessions: sessions.slice(0, 10).map(lesson => ({
      id: lesson.id, startsAt: lesson.startsAt, className: lesson.class.name, topic: lesson.topic,
    })),
    notes: fuzzySearch(notes, query, n => [n.notes]).slice(0, 10),
  };
}
