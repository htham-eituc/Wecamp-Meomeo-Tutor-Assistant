import { InvitationStatus, StudentStatus, type Prisma } from "../generated/prisma/client.js";
import { prisma } from "../config/prisma.js";
import { pricingDay } from "./pricing-service.js";
import { openMemberships } from "./participation.js";
import { fromDbDate } from "./enrollment-rules.js";
import {
  MAX_CORRECTION_NOTE,
  createToken,
  expiryFrom,
  hashToken,
  invitationState,
  isValidEmail,
  tutorInviteState,
  type InvitationState,
} from "./invitation-rules.js";
import { ServiceError, translateDbError } from "./service-error.js";
import { findOwnedStudent } from "./student-service.js";

type Db = Prisma.TransactionClient;
type Viewer = { userId: string; email: string | null };


/** Names of the classes an invitation links the student to: every enrollment that has not ended. */
async function currentClassNames(db: Db, studentId: string): Promise<string[]> {
  const rows = await db.enrollment.findMany({
    where: { studentId, ...openMemberships(pricingDay()) },
    include: { class: { select: { name: true } } },
    orderBy: { startsOn: "asc" },
  });
  return [...new Set(rows.map((r) => r.class.name))];
}

/** What the tutor sees in the invite dialog. The link itself cannot be shown again: only its hash is stored. */
export async function getInviteStatus(tutorId: string, studentId: string) {
  await findOwnedStudent(tutorId, studentId);
  const [linked, invitations] = await Promise.all([
    prisma.studentAccess.count({ where: { studentId } }),
    prisma.invitation.findMany({ where: { studentId }, orderBy: { createdAt: "asc" } }),
  ]);
  const state = tutorInviteState(invitations, new Date());
  const latest = invitations.filter((i) => i.status !== "REVOKED" && i.status !== "ACCEPTED").at(-1);
  return {
    linked: linked > 0,
    state,
    invitation:
      latest && state !== "none"
        ? {
            recipientEmail: latest.recipientEmail,
            expiresAt: latest.expiresAt.toISOString(),
            correctionNote: latest.status === InvitationStatus.CORRECTION_REQUESTED ? latest.correctionNote : null,
          }
        : null,
  };
}

/** Creates a link for the student profile. Older open links stop working. The raw token is returned once. */
export async function createInvitation(tutorId: string, studentId: string, body: Record<string, unknown>) {
  const recipientEmail = typeof body.recipientEmail === "string" ? body.recipientEmail.trim() : "";
  if (!isValidEmail(recipientEmail)) {
    throw new ServiceError(400, "VALIDATION_ERROR", "Invalid input.", {
      recipientEmail: "Enter a valid email, e.g. name@example.com.",
    });
  }

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`invite:${studentId}`}, 2))`;

    const student = await tx.student.findFirst({ where: { id: studentId, tutorId } });
    if (!student) throw new ServiceError(404, "NOT_FOUND", "Student not found.");
    if (student.status !== StudentStatus.ACTIVE) {
      throw new ServiceError(409, "STUDENT_ARCHIVED", "An archived student cannot be invited.");
    }
    if ((await tx.studentAccess.count({ where: { studentId } })) > 0) {
      throw new ServiceError(409, "ALREADY_LINKED", "This student has already connected an account.");
    }
    const classNames = await currentClassNames(tx, studentId);
    if (classNames.length === 0) {
      throw new ServiceError(409, "NO_ACTIVE_ENROLLMENT", "Enroll the student in a class before inviting them.");
    }

    await tx.invitation.updateMany({
      where: { studentId, status: { in: [InvitationStatus.PENDING, InvitationStatus.CORRECTION_REQUESTED] } },
      data: { status: InvitationStatus.REVOKED },
    });
    const { token, tokenHash } = createToken();
    const created = await tx.invitation.create({
      data: { studentId, recipientEmail, tokenHash, expiresAt: expiryFrom(new Date()) },
    });
    return {
      token,
      recipientEmail: created.recipientEmail,
      expiresAt: created.expiresAt.toISOString(),
      classNames,
    };
  });
}

type Loaded = NonNullable<Awaited<ReturnType<typeof load>>>;

async function load(db: Db, token: string) {
  if (!token || token.length > 200) return null;
  return db.invitation.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { student: { include: { tutor: { select: { fullName: true } } } } },
  });
}

async function describe(db: Db, invitation: Loaded, viewer: Viewer): Promise<{ state: InvitationState; invitation: ReturnType<typeof toView> }> {
  const tutorId = invitation.student.tutorId;
  // This helper also runs inside acceptance/correction transactions on one connection.
  const studentLinked = await db.studentAccess.count({ where: { studentId: invitation.studentId } });
  const elsewhere = await db.studentAccess.count({
      where: { userId: viewer.userId, student: { tutorId, id: { not: invitation.studentId } } },
    });
  const state = invitationState(
    invitation,
    { email: viewer.email, studentLinked: studentLinked > 0, accountLinkedElsewhere: elsewhere > 0 },
    new Date(),
  );
  const classNames = await currentClassNames(db, invitation.studentId);
  return { state, invitation: toView(invitation, classNames) };
}

function toView(invitation: Loaded, classNames: string[]) {
  return {
    studentName: invitation.student.fullName,
    tutorName: invitation.student.tutor.fullName,
    classNames,
    expiresAt: invitation.expiresAt.toISOString(),
  };
}

const NOT_FOUND = { state: "not-found" as const, invitation: null };

/** Shown to a signed-in student before they decide. The recipient email stays hidden. */
export async function openInvitation(viewer: Viewer, token: string) {
  const invitation = await load(prisma, token);
  if (!invitation) return NOT_FOUND;
  return describe(prisma, invitation, viewer);
}

const REFUSALS: Record<Exclude<InvitationState, "valid">, { status: number; message: string }> = {
  "not-found": { status: 404, message: "Invitation not found." },
  expired: { status: 409, message: "This invitation has expired. Ask your tutor for a new link." },
  revoked: { status: 409, message: "This link was replaced. Use the latest link your tutor sent." },
  accepted: { status: 409, message: "This invitation has already been accepted." },
  "already-linked": { status: 409, message: "This student profile is already linked to an account." },
  "account-conflict": {
    status: 409,
    message: "Your account is already linked to another student profile of this tutor. Ask your tutor to correct it.",
  },
  "email-mismatch": { status: 403, message: "This invitation was sent to a different email address." },
  "correction-requested": { status: 409, message: "A correction was requested for this invitation." },
};

function refuse(state: Exclude<InvitationState, "valid">): never {
  const { status, message } = REFUSALS[state];
  throw new ServiceError(status, state.toUpperCase().replace(/-/g, "_"), message);
}

/** Links the signed-in account to the student profile, which gives it every class of that profile. */
export async function acceptInvitation(viewer: Viewer, token: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      const first = await load(tx, token);
      if (!first) return refuse("not-found");

      // Same lock the database trigger takes when access is created, keyed by tutor and account.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${first.student.tutorId}:${viewer.userId}`}, 0))`;
      const invitation = (await load(tx, token))!;

      if (invitation.student.status !== StudentStatus.ACTIVE)
        throw new ServiceError(409, "STUDENT_ARCHIVED", "This profile is archived. Contact your tutor.");
      const { state } = await describe(tx, invitation, viewer);
      if (state !== "valid") return refuse(state);

      // Single use: only a still-pending row can be taken.
      const taken = await tx.invitation.updateMany({
        where: { id: invitation.id, status: InvitationStatus.PENDING },
        data: { status: InvitationStatus.ACCEPTED, acceptedAt: new Date() },
      });
      if (taken.count !== 1) return refuse("accepted");

      await tx.studentAccess.create({
        data: { userId: viewer.userId, studentId: invitation.studentId, accessType: "SELF" },
      });
      const classNames = await currentClassNames(tx, invitation.studentId);
      return { state: "accepted" as const, invitation: toView(invitation, classNames) };
    });
  } catch (error) {
    return translateDbError(error);
  }
}

/** The student reports a wrong class or person instead of accepting. */
export async function requestCorrection(viewer: Viewer, token: string, rawNote: unknown) {
  const note = typeof rawNote === "string" ? rawNote.trim() : "";
  if (!note) throw new ServiceError(400, "VALIDATION_ERROR", "Invalid input.", { note: "Tell your tutor what needs fixing." });
  if (note.length > MAX_CORRECTION_NOTE) {
    throw new ServiceError(400, "VALIDATION_ERROR", "Invalid input.", { note: `Use ${MAX_CORRECTION_NOTE} characters or fewer.` });
  }

  return prisma.$transaction(async (tx) => {
    const invitation = await load(tx, token);
    if (!invitation) return refuse("not-found");
    const { state } = await describe(tx, invitation, viewer);
    // A wrong-email viewer may still report that the link reached the wrong person.
    if (state !== "valid" && state !== "email-mismatch") return refuse(state);

    const changed = await tx.invitation.updateMany({
      where: { id: invitation.id, status: InvitationStatus.PENDING },
      data: { status: InvitationStatus.CORRECTION_REQUESTED, correctionNote: note },
    });
    if (changed.count !== 1) return refuse("revoked");
    return { state: "correction-requested" as const, expiresAt: fromDbDate(invitation.expiresAt) };
  });
}
