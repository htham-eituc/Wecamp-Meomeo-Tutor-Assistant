import { useServerQuery, useServerAction } from "../../hooks/use-server-query";
import { useEffect, useState, type CSSProperties } from "react";
import { Link, useParams } from "react-router-dom";

import { forgetInvite, rememberInvite } from "../../auth/pending-invite";
import { useAuth } from "../../auth/auth-context";
import { Banner, Button, TextField } from "../../components/ui";
import {
  acceptInvitation,
  openInvitation,
  requestCorrection,
  type InvitationState,
} from "../../features/students/invitation-service";

const PROBLEMS: Record<
  Exclude<InvitationState, "valid" | "accepted" | "correction-requested">,
  { title: string; body: string }
> = {
  "not-found": {
    title: "Invitation not found",
    body: "Check that you opened the full link, or ask your tutor to send it again.",
  },
  expired: {
    title: "This invitation has expired",
    body: "Ask your tutor to send you a new link.",
  },
  revoked: {
    title: "This link was replaced",
    body: "Your tutor created a newer invitation. Use the latest link they sent you.",
  },
  "already-linked": {
    title: "This profile is already linked",
    body: "An account is already connected to this student profile. Contact your tutor if that wasn't you.",
  },
  "account-conflict": {
    title: "Your account is already linked to another profile",
    body: "Your account is connected to a different student profile of this tutor. Ask your tutor to correct it.",
  },
  "email-mismatch": {
    title: "This invitation was sent to another email",
    body: "Sign in with the email address your tutor invited, or ask your tutor to send the link to your address.",
  },
};

const MAX_NOTE = 500;

const ACTIONS: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "center",
  gap: "var(--space-2)",
};

export function AcceptInvitationPage() {
  const { token = "" } = useParams();
  const { session, profile, loading, initialized } = useAuth();
  const query = useServerQuery(["invitation", token], () => openInvitation(token), { enabled: initialized && !loading && profile?.role === "STUDENT", staleTime: 0, gcTime: 0 });
  const invitation = query.data?.invitation ?? null;
  const state = query.isError ? "error" : query.data?.state ?? "loading";
  const mutate = useServerAction([["student-link"], ["student-classes"], ["student-sessions"], ["student-bills"], ["availability"]]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [correcting, setCorrecting] = useState(false);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string>();

  const isStudent = profile?.role === "STUDENT";

  useEffect(() => {
    if (!initialized || loading) return;
    if (!session) {
      // Sign-in brings the student back here. It does not accept the invitation.
      rememberInvite(`/invite/${token}`);
      return;
    }
    if (!isStudent) return;
    forgetInvite();
  }, [token, session, isStudent, initialized, loading]);

  async function accept() {
    setSaving(true);
    setSaveError("");
    try {
      const result = await mutate(() => acceptInvitation(token));
      query.setData({ ...result, invitation: result.invitation ?? invitation });
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function sendCorrection() {
    const text = note.trim();
    if (!text) {
      setNoteError("Tell your tutor what needs fixing.");
      return;
    }
    if (text.length > MAX_NOTE) {
      setNoteError(`Use ${MAX_NOTE} characters or fewer.`);
      return;
    }
    setSaving(true);
    setSaveError("");
    try {
      const state = await mutate(() => requestCorrection(token, text));
      query.setData(previous => previous && ({ ...previous, state }));
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  if (!initialized || loading) return <p>Loading invitation…</p>;

  if (!session) {
    return (
      <div style={{ display: "grid", gap: "var(--space-4)" }}>
        <Banner tone="info" title="Sign in to review this invitation">
          Sign in with the student account that uses the email your tutor invited. You will come back
          here to review the classes before you accept.
        </Banner>
        <div style={ACTIONS}>
          <Link to="/sign-in">
            <Button>Sign in</Button>
          </Link>
          <Link to="/register">
            <Button variant="secondary">Create a student account</Button>
          </Link>
        </div>
      </div>
    );
  }

  if (!isStudent) {
    return (
      <Banner tone="warning" title="This invitation is for a student account">
        You are signed in as a tutor. Sign out and sign in with the student account to continue.
      </Banner>
    );
  }

  if (state === "loading") return <p>Loading invitation…</p>;

  if (state === "error") {
    return (
      <Banner tone="danger" title="Could not load the invitation">
        Refresh the page to try again.
      </Banner>
    );
  }

  if (state === "accepted") {
    return (
      <div style={{ display: "grid", gap: "var(--space-4)" }}>
        <Banner tone="success" title="You're in">
          This invitation has been accepted. You are linked to {invitation?.classNames.join(", ")}.
        </Banner>
        <div style={ACTIONS}>
          <Link to="/student/schedule">
            <Button>Open my portal</Button>
          </Link>
        </div>
      </div>
    );
  }

  if (state === "correction-requested") {
    return (
      <Banner tone="success" title="Your tutor has been asked to fix this">
        Your tutor will update the details and send you a new link. This link no longer works.
      </Banner>
    );
  }

  if (state !== "valid") {
    return (
      <Banner tone="warning" title={PROBLEMS[state].title}>
        {PROBLEMS[state].body}
      </Banner>
    );
  }

  return (
    <div style={{ display: "grid", gap: "var(--space-4)" }}>
      <h1 className="heading">Connect to {invitation?.tutorName}</h1>
      <p>
        Your tutor invited you to connect to the student profile of{" "}
        <strong>{invitation?.studentName}</strong>. Accept only if this is you and these are the
        classes you expect.
      </p>
      <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "var(--space-2) var(--space-4)", margin: 0 }}>
        <dt>{invitation && invitation.classNames.length === 1 ? "Class" : "Classes"}</dt>
        <dd style={{ margin: 0 }}>{invitation?.classNames.join(", ")}</dd>
        <dt>Tutor</dt>
        <dd style={{ margin: 0 }}>{invitation?.tutorName}</dd>
        <dt>Student profile</dt>
        <dd style={{ margin: 0 }}>{invitation?.studentName}</dd>
      </dl>
      {saveError && (
        <Banner tone="danger" title={correcting ? "Could not send" : "Could not accept"}>
          {saveError}
        </Banner>
      )}
      {correcting ? (
        <>
          <TextField
            label="What needs to be fixed? *"
            hint="For example: a class is missing, or this is not my profile."
            multiline
            value={note}
            error={noteError}
            onChange={(event) => {
              setNote(event.target.value);
              setNoteError(undefined);
            }}
          />
          <div style={ACTIONS}>
            <Button loading={saving} onClick={sendCorrection}>
              Send to tutor
            </Button>
            <Button variant="secondary" onClick={() => setCorrecting(false)}>
              Back
            </Button>
          </div>
        </>
      ) : (
        <div style={ACTIONS}>
          <Button loading={saving} onClick={accept}>
            Accept invitation
          </Button>
          <Button variant="secondary" onClick={() => setCorrecting(true)}>
            Request correction
          </Button>
        </div>
      )}
    </div>
  );
}
