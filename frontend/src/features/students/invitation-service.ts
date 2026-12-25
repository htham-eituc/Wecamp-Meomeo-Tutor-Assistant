import { authedRequest } from "../../services/authed";

/** What the tutor sees for a student's latest invitation. */
export type InviteState = "none" | "pending" | "expired" | "correction-requested";

/** What the person opening an invitation link should see. */
export type InvitationState =
  | "valid"
  | "not-found"
  | "expired"
  | "revoked"
  | "accepted"
  | "already-linked"
  | "account-conflict"
  | "email-mismatch"
  | "correction-requested";

export type InviteStatus = {
  linked: boolean;
  state: InviteState;
  /** The open invitation, if any. Its link cannot be shown again: the server keeps only a hash. */
  invitation: { recipientEmail: string; expiresAt: string; correctionNote: string | null } | null;
};

/** A freshly created invitation. The token exists only in this response. */
export type CreatedInvitation = {
  token: string;
  recipientEmail: string;
  expiresAt: string;
  classNames: string[];
  /** ISO timestamp, set once the link has been emailed to the student (mock). */
  emailedAt?: string;
};

/** What a student sees before deciding. */
export type InvitationView = {
  studentName: string;
  tutorName: string;
  classNames: string[];
  expiresAt: string;
};

export function invitationUrl(token: string): string {
  return `${window.location.origin}/invite/${token}`;
}

export async function getInviteStatus(studentId: string): Promise<InviteStatus> {
  return authedRequest<InviteStatus>(`/api/students/${studentId}/invitation`);
}

/** Creates a link for the student profile. Older open links stop working. */
export async function createInvitation(studentId: string, recipientEmail: string): Promise<CreatedInvitation> {
  return authedRequest<CreatedInvitation>(`/api/students/${studentId}/invitations`, {
    method: "POST",
    body: { recipientEmail },
  });
}

/**
 * Emails the invite link to the recipient. Mock: the backend has no mail endpoint yet.
 * Replace the body with the API call that sends the invitation email.
 */
export async function sendInvitationEmail(invitation: CreatedInvitation): Promise<CreatedInvitation> {
  return { ...invitation, emailedAt: new Date().toISOString() };
}

/** For the enrollment list: whether the student is linked, and the state of the latest invite. */
export async function getInviteSummary(
  studentId: string,
): Promise<{ linked: boolean; state: InviteState; correctionNote: string | null }> {
  const { linked, state, invitation } = await getInviteStatus(studentId);
  return { linked, state, correctionNote: invitation?.correctionNote ?? null };
}

export async function openInvitation(
  token: string,
): Promise<{ state: InvitationState; invitation: InvitationView | null }> {
  return authedRequest(`/api/invitations/${encodeURIComponent(token)}`);
}

/** Validity is checked again on the server: the link may have changed since the page was opened. */
export async function acceptInvitation(
  token: string,
): Promise<{ state: InvitationState; invitation: InvitationView | null }> {
  return authedRequest(`/api/invitations/${encodeURIComponent(token)}/accept`, { method: "POST" });
}

/** The student flags a problem (wrong class, wrong person) instead of accepting. */
export async function requestCorrection(token: string, note: string): Promise<InvitationState> {
  await authedRequest(`/api/invitations/${encodeURIComponent(token)}/correction`, {
    method: "POST",
    body: { note },
  });
  return "correction-requested";
}
