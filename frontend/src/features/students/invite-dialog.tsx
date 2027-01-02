import { useServerQuery, useServerAction } from "../../hooks/use-server-query";
import { useState, type FormEvent } from "react";

import { Banner, Button, Dialog, TextField } from "../../components/ui";
import { formatDMY } from "../../lib/date";
import {
  createInvitation,
  getInviteStatus,
  invitationUrl,
  sendInvitationEmail,
  type CreatedInvitation,
} from "./invitation-service";
import type { Student } from "./student-service";

type InviteDialogProps = {
  student: Student;
  /** Names of the classes the student is enrolled in; the link covers all of them. */
  classNames: string[];
  onBack?: () => void;
  onClose: () => void;
  copyOnly?: boolean;
  /** Opens the student form, so the tutor can fix what the student asked to correct. */
  onEdit?: () => void;
};

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function InviteDialog({ student, classNames, onBack, onClose, copyOnly = false, onEdit }: InviteDialogProps) {
  const query = useServerQuery(["invite-status", student.id], () => getInviteStatus(student.id), { staleTime: 30_000 });
  const current = query.data;
  const status = query.isError ? "error" : query.isPending ? "loading" : "ready";
  const mutate = useServerAction([["invite-status", student.id], ["students"], ["class-members"]]);
  // The link exists only in the response that created it, so it is kept here.
  const [created, setCreated] = useState<CreatedInvitation | null>(null);
  const [emailDraft, setEmail] = useState<string>();
  const email = emailDraft ?? current?.invitation?.recipientEmail ?? student.email ?? "";
  const [emailError, setEmailError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const [emailing, setEmailing] = useState(false);
  const [emailFailed, setEmailFailed] = useState(false);

  const linked = current?.linked ?? false;
  const previous = current?.invitation ?? null;

  async function create(event?: FormEvent) {
    event?.preventDefault();
    if (saving) return;

    const recipientEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail) || recipientEmail.length > 254) {
      setEmailError("Enter a valid email, e.g. name@example.com.");
      return;
    }

    setSaving(true);
    setSaveError("");
    setCopy("idle");
    try {
      setCreated(await mutate(() => createInvitation(student.id, recipientEmail)));
    } catch (error) {
      setSaveError(messageOf(error, "Try again in a moment."));
    } finally {
      setSaving(false);
    }
  }

  async function emailLink(invitation: CreatedInvitation) {
    if (emailing) return;
    setEmailing(true);
    setEmailFailed(false);
    try {
      setCreated(await mutate(() => sendInvitationEmail(invitation)));
    } catch {
      setEmailFailed(true);
    } finally {
      setEmailing(false);
    }
  }

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  const link = created ? invitationUrl(created.token) : "";
  const showForm = status === "ready" && !linked && !created;

  return (
    <Dialog
      open
      title={`Invite ${student.fullName}`}
      description={`This link connects ${student.fullName}'s account to their profile and gives them access to their eligible classes: ${classNames.join(", ")}.`}
      onClose={() => { if (!saving) onClose(); }}
      footer={
        <>
          <Button variant="secondary" disabled={saving} onClick={onBack ?? onClose}>
            {onBack ? "Back" : "Close"}
          </Button>
          {showForm && (
            <Button type="submit" form="invite-form" loading={saving}>
              {previous ? "Create a new link" : "Create invite link"}
            </Button>
          )}
          {status === "ready" && !linked && created && (
            <>
              {!copyOnly && <Button
                variant="secondary"
                icon={created.emailedAt ? "check" : undefined}
                loading={emailing}
                onClick={() => emailLink(created)}
              >
                {created.emailedAt ? "Email sent. Send again" : "Send by email"}
              </Button>}
              <Button icon={copy === "copied" ? "check" : undefined} onClick={() => copyLink(link)}>
                {copy === "copied" ? "Copied" : "Copy link"}
              </Button>
            </>
          )}
        </>
      }
    >
      <div style={{ display: "grid", gap: "var(--space-4)" }}>
        {status === "loading" && <p>Loading…</p>}

        {status === "error" && (
          <Banner tone="danger" title="Could not load the invitation">
            Go back and try again.
          </Banner>
        )}

        {saveError && (
          <Banner tone="danger" title="Could not create the link">
            {saveError}
          </Banner>
        )}

        {emailFailed && (
          <Banner tone="danger" title="Could not send the email">
            Try again, or copy the link and send it yourself.
          </Banner>
        )}

        {status === "ready" && linked && (
          <Banner tone="success" title="Already linked">
            {student.fullName} has already connected an account. No invitation is needed.
          </Banner>
        )}

        {showForm && current?.state === "correction-requested" && previous && (
          <Banner tone="warning" title="The student asked for a correction">
            “{previous.correctionNote}” Fix the details, then create a new link. The old link no longer
            works.
            {onEdit && (
              <div style={{ marginTop: "var(--space-2)" }}>
                <Button variant="secondary" size="sm" disabled={saving} onClick={onEdit}>Edit student</Button>
              </div>
            )}
          </Banner>
        )}

        {showForm && (current?.state === "pending" || current?.state === "expired") && previous && (
          <Banner tone="info" title={current.state === "expired" ? "The last link expired" : "A link was already created"}>
            {copyOnly ? "For" : "Sent to"} {previous.recipientEmail}, {current.state === "expired" ? "expired" : "expires"} on{" "}
            {formatDMY(new Date(previous.expiresAt))}. For security a link can't be shown again. Create a
            new link to {copyOnly ? "copy it" : "copy or email it"}; the old one will stop working.
          </Banner>
        )}

        {showForm && (
          <form id="invite-form" noValidate onSubmit={create}>
            <TextField
              label="Recipient email *"
              hint="The student must sign in with this email to accept."
              type="email"
              value={email}
              error={emailError}
              onChange={(event) => {
                setEmail(event.target.value);
                setEmailError(undefined);
              }}
            />
          </form>
        )}

        {status === "ready" && !linked && created && (
          <>
            <TextField
              label="Invite link"
              readOnly
              value={link}
              hint={`For ${created.recipientEmail}${
                created.emailedAt ? ` (emailed ${formatDMY(new Date(created.emailedAt))})` : ""
              }. Expires on ${formatDMY(new Date(created.expiresAt))}.`}
              onFocus={(event) => event.target.select()}
            />
            {copy === "failed" && (
              <Banner tone="warning">Couldn't copy automatically. Select the link and copy it.</Banner>
            )}
            <div style={{ display: "flex", justifyContent: "center" }}>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setCreated(null);
                  setCopy("idle");
                }}
              >
                Replace with a new link
              </Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
