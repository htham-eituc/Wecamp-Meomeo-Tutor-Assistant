import { closeEnrollments } from "./archive-service.js";
import { changeMembership, openMemberships } from "./participation.js";
import { fuzzySearch } from "@wecamp/search";
import { StudentStatus, type Prisma } from "../generated/prisma/client.js";
import { prisma } from "../config/prisma.js";
import { tutorInviteState } from "./invitation-rules.js";
import { pricingDay } from "./pricing-service.js";
import { ServiceError } from "./service-error.js";
import { hasContactPhone, parseStudentInput, PHONE_REQUIRED, type StudentFields } from "./student-validation.js";

const withLinks = (tutorId: string, now = new Date()) => ({
  access: { where: { accessType: "SELF" }, take: 1, select: { user: { select: { avatarPath: true } } } },
  _count: { select: { access: true, enrollments: { where: { ...openMemberships(pricingDay(now)), class: { tutorId } } } } },
  invitations: {
    where: { status: { notIn: ["REVOKED", "ACCEPTED"] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 1,
    select: { status: true, expiresAt: true, correctionNote: true },
  },
} satisfies Prisma.StudentInclude);

type StudentRow = Prisma.StudentGetPayload<{ include: ReturnType<typeof withLinks> }>;

export function serializeStudent(student: StudentRow, now = new Date()) {
  const linked = student._count.access > 0;
  const inviteState = linked ? "none" : tutorInviteState(student.invitations, now);
  return {
    id: student.id,
    fullName: student.fullName,
    avatarPath: student.access[0]?.user.avatarPath ?? null,
    phone: student.phone,
    email: student.email,
    parentName: student.parentName,
    parentPhone: student.parentPhone,
    parentEmail: student.parentEmail,
    notes: student.notes,
    status: student.status,
    linked,
    inviteState,
    canInvite: student.status === StudentStatus.ACTIVE && !linked && student._count.enrollments > 0,
    correctionNote: inviteState === "correction-requested" ? (student.invitations[0]?.correctionNote ?? null) : null,
  };
}

export async function listStudents(tutorId: string, status?: StudentStatus, query = "") {
  const now = new Date();
  const rows = await prisma.student.findMany({
    where: { tutorId, ...(status ? { status } : {}) },
    include: withLinks(tutorId, now),
    orderBy: { fullName: "asc" },
  });
  return fuzzySearch(rows, query, s => [s.fullName, s.parentName], s => [s.phone, s.parentPhone]).map(row => serializeStudent(row, now));
}

export async function findOwnedStudent(tutorId: string, studentId: string) {
  const student = await prisma.student.findFirst({ where: { id: studentId, tutorId }, include: withLinks(tutorId) });
  if (!student) throw new ServiceError(404, "NOT_FOUND", "Student not found.");
  return student;
}

export async function getStudent(tutorId: string, studentId: string) {
  return serializeStudent(await findOwnedStudent(tutorId, studentId));
}

function invalid(errors: Record<string, string>): never {
  throw new ServiceError(400, "VALIDATION_ERROR", "Invalid input.", errors);
}

export async function createStudent(tutorId: string, body: Record<string, unknown>) {
  const { value, errors } = parseStudentInput(body, false);
  if (Object.keys(errors).length > 0) invalid(errors);
  const created = await prisma.student.create({
    data: { tutorId, ...(value as StudentFields) },
    include: withLinks(tutorId),
  });
  return serializeStudent(created);
}

export async function updateStudent(tutorId: string, studentId: string, body: Record<string, unknown>) {
  return changeMembership(prisma, tx => patchStudent(tx, tutorId, studentId, body));
}

async function patchStudent(tx: Prisma.TransactionClient, tutorId: string, studentId: string, body: Record<string, unknown>) {
  const saved = await tx.student.findFirst({ where: { id: studentId, tutorId } });
  if (!saved) throw new ServiceError(404, "NOT_FOUND", "Student not found.");
  const { value, errors } = parseStudentInput(body, true);

  // A patch that touches the phones must leave the profile with at least one. Archiving alone is fine.
  const phone = "phone" in value ? value.phone : saved.phone;
  const parentPhone = "parentPhone" in value ? value.parentPhone : saved.parentPhone;
  const touchesPhone = "phone" in value || "parentPhone" in value;
  if (touchesPhone && !hasContactPhone(phone, parentPhone) && !errors.phone && !errors.parentPhone) {
    errors.phone = PHONE_REQUIRED;
    errors.parentPhone = PHONE_REQUIRED;
  }

  let status: StudentStatus | undefined;
  if ("status" in body) {
    if (body.status !== StudentStatus.ACTIVE && body.status !== StudentStatus.ARCHIVED) {
      errors.status = "Status must be ACTIVE or ARCHIVED.";
    } else {
      status = body.status;
    }
  }
  if (Object.keys(errors).length > 0) invalid(errors);

  if (status === "ARCHIVED" && saved.status === "ACTIVE")
    await closeEnrollments(tx, tutorId, studentId, new Date());
  const updated = await tx.student.update({
    where: { id: studentId },
    data: { ...value, ...(status ? { status } : {}) },
    include: withLinks(tutorId),
  });
  return serializeStudent(updated);
}

/** A student with any enrollment, invitation or account link is archived instead of deleted. */
export async function deleteStudent(tutorId: string, studentId: string) {
  await findOwnedStudent(tutorId, studentId);
  const [enrollments, invitations, access] = await Promise.all([
    prisma.enrollment.count({ where: { studentId } }),
    prisma.invitation.count({ where: { studentId } }),
    prisma.studentAccess.count({ where: { studentId } }),
  ]);
  if (enrollments + invitations + access > 0) {
    throw new ServiceError(409, "RECORD_IN_USE", "This student has records and can only be archived.");
  }
  await prisma.student.delete({ where: { id: studentId } });
}
