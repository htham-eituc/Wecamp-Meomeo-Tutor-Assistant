import { useEffect, useState } from "react";

import { Badge, Banner, Button, Card, DatePicker, Dialog, Select, StatusBadge, type StatusName } from "../../components/ui";
import { formatDMY, parseISO } from "../../lib/date";
import {
  createEnrollment,
  listClassOptions,
  listEnrollments,
  updateEnrollment,
  type ClassOption,
  type Enrollment,
  type EnrollmentInput,
} from "./enrollment-service";
import { invitationClassNames } from "./invitation-classes";
import { getInviteSummary, type InviteState } from "./invitation-service";
import { InviteDialog } from "./invite-dialog";
import type { Student } from "./student-service";
import { validateEnrollment, type EnrollmentErrors } from "./validate-enrollment";

type View =
  | { kind: "list" }
  | { kind: "add" }
  | { kind: "edit"; enrollment: Enrollment }
  | { kind: "end"; enrollment: Enrollment };

function formatDate(iso: string): string {
  return formatDMY(parseISO(iso));
}

function statusOf(enrollment: Enrollment, today: string): StatusName {
  if (enrollment.participationEndsAt || (enrollment.endsOn && enrollment.endsOn < today)) return "ended";
  if (enrollment.startsOn > today) return "upcoming";
  return "active";
}

const INVITE_BADGES: Record<
  InviteState,
  { label: string; tone: "neutral" | "accent" | "success" | "warning" } | null
> = {
  none: null,
  pending: { label: "Invite sent", tone: "accent" },
  expired: { label: "Invite expired", tone: "warning" },
  "correction-requested": { label: "Correction requested", tone: "warning" },
};

type EnrollmentsDialogProps = {
  student: Student;
  onClose: () => void;
  initialAction?: { kind: "add"; classId: string; className: string } | { kind: "edit" | "end"; enrollment: Enrollment };
  onSaved?: () => void;
};

function initialValues(view: View, today: string, classId = ""): EnrollmentInput {
  if (view.kind === "list") return { classId: "", startsOn: "", endsOn: null };
  if (view.kind === "add") return { classId, startsOn: today, endsOn: null };
  const { classId: enrolledClass, startsOn, endsOn } = view.enrollment;
  const earliest = startsOn > today ? startsOn : today;
  return { classId: enrolledClass, startsOn, endsOn: view.kind === "end" ? (endsOn && endsOn < earliest ? endsOn : earliest) : endsOn };
}

export function EnrollmentsDialog({ student, onClose, initialAction, onSaved }: EnrollmentsDialogProps) {
  const [today] = useState(() => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10));
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [view, setView] = useState<View>(() => initialAction?.kind === "edit" ? { kind: "edit", enrollment: initialAction.enrollment }
    : initialAction?.kind === "end" ? { kind: "end", enrollment: initialAction.enrollment }
    : { kind: initialAction ? "add" : "list" });
  const fixedClass = initialAction?.kind === "add" ? initialAction : null;
  const [values, setValues] = useState<EnrollmentInput>(() => initialValues(view, today, fixedClass?.classId));
  const [errors, setErrors] = useState<EnrollmentErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [inviting, setInviting] = useState(false);
  const [linked, setLinked] = useState(false);
  const [inviteState, setInviteState] = useState<InviteState>("none");
  const [correctionNote, setCorrectionNote] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([initialAction ? Promise.resolve([]) : listClassOptions(), listEnrollments(student.id)])
      .then(([classList, enrollmentList]) => {
        setClasses(classList);
        setEnrollments(enrollmentList);
        setStatus("ready");
      })
      .catch(() => setStatus("error"));
  }, [student.id, initialAction]);

  // Reload when the invite window closes, so the badges show what the tutor just did.
  useEffect(() => {
    if (inviting || initialAction) return;
    getInviteSummary(student.id)
      .then((summary) => {
        setLinked(summary.linked);
        setInviteState(summary.state);
        setCorrectionNote(summary.correctionNote);
      })
      .catch(() => undefined);
  }, [student.id, inviting, initialAction]);

  function open(next: View) {
    setView(next);
    setErrors({});
    setSaveError("");
    setValues(initialValues(next, today));
  }

  function change(patch: Partial<EnrollmentInput>) {
    setValues({ ...values, ...patch });
    setErrors({});
  }

  async function save() {
    if (saving || view.kind === "list" || status !== "ready" || student.status !== "ACTIVE") return;

    const editingId = view.kind === "add" ? null : view.enrollment.id;
    const others = enrollments.filter((e) => !e.cancelledAt && e.id !== editingId);
    const nextErrors = validateEnrollment(values, others);
    if (view.kind === "end" && !values.endsOn) nextErrors.endsOn = "Choose the last day in class.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSaving(true);
    setSaveError("");
    try {
      if (editingId) {
        const updated = await updateEnrollment(editingId, values);
        setEnrollments((current) => current.map((e) => (e.id === updated.id ? updated : e)));
      } else {
        const created = await createEnrollment(student.id, values);
        setEnrollments((current) => [...current, created]);
      }
      onSaved?.();
      if (initialAction) onClose();
      else setView({ kind: "list" });
    } catch (error) {
      setSaveError(error instanceof Error && error.message ? error.message : "Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  // An enrollment keeps its class name even when the class is no longer open for new students.
  const className = (id: string) =>
    enrollments.find((e) => e.classId === id)?.className ?? classes.find((c) => c.id === id)?.name ?? "Unknown class";

  // The invite links the student to every class they are still in, not just one.
  const inviteClassNames = invitationClassNames(enrollments);
  const inviteBadge = INVITE_BADGES[inviteState];

  if (inviting) {
    return (
      <InviteDialog
        student={student}
        classNames={inviteClassNames}
        onBack={() => setInviting(false)}
        onClose={onClose}
      />
    );
  }

  const titles = {
    list: `${student.fullName}'s classes`,
    add: "Enroll in a class",
    edit: "Edit enrollment dates",
    end: "End enrollment",
  };

  return (
    <Dialog
      open
      title={titles[view.kind]}
      description={
        view.kind === "end"
          ? `${student.fullName} will leave ${className(view.enrollment.classId)} after the date below. Earlier history is kept.`
          : fixedClass ? `Enroll ${student.fullName} in ${fixedClass.className}.` : undefined
      }
      onClose={onClose}
      footer={
        view.kind === "list" ? (
          status === "ready" && student.status === "ACTIVE" && (
            <Button icon="plus" onClick={() => open({ kind: "add" })}>
              Enroll in a class
            </Button>
          )
        ) : (
          <>
            <Button variant="secondary" onClick={initialAction ? onClose : () => open({ kind: "list" })}>
              {initialAction ? "Cancel" : "Back"}
            </Button>
            <Button
              variant={view.kind === "end" ? "danger-solid" : "primary"}
              loading={saving}
              disabled={status !== "ready" || student.status !== "ACTIVE"}
              onClick={save}
            >
              {view.kind === "end" ? "End enrollment" : "Save"}
            </Button>
          </>
        )
      }
    >
      {/* minHeight leaves room for the date picker popup inside the dialog. */}
      <div
        style={{
          display: "grid",
          gap: "var(--space-4)",
          alignContent: "start",
          minHeight: view.kind === "list" ? undefined : "26rem",
        }}
      >
        {status === "loading" && <p role="status">Loading classes…</p>}

        {status === "error" && (
          <Banner tone="danger" title="Could not load classes">
            Close this window and try again.
          </Banner>
        )}

        {saveError && (
          <Banner tone="danger" title="Could not save">
            {saveError}
          </Banner>
        )}

        {status === "ready" && view.kind === "list" && (
          <>
            {!linked && correctionNote && (
              <Banner tone="warning" title={`${student.fullName} asked for a correction`}>
                “{correctionNote}” Fix the details, then resend the invite.
              </Banner>
            )}
            {enrollments.length === 0 && <p>Not enrolled in any class yet.</p>}
            {enrollments.length > 0 && (linked || inviteBadge || inviteClassNames.length > 0) && (
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--space-2)" }}>
                {linked ? (
                  <Badge tone="success" icon="check">
                    Account linked to all classes
                  </Badge>
                ) : (
                  <>
                    {inviteBadge && <Badge tone={inviteBadge.tone}>{inviteBadge.label}</Badge>}
                    {inviteClassNames.length > 0 && student.status === "ACTIVE" && (
                      <Button variant="secondary" size="sm" onClick={() => setInviting(true)}>
                        {inviteBadge ? "Resend invite" : "Invite to all classes"}
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}
            {enrollments.map((enrollment) => {
              const enrollmentStatus = statusOf(enrollment, today);
              return (
                <Card key={enrollment.id}>
                  <div style={{ display: "grid", gap: "var(--space-2)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: "var(--space-3)" }}>
                      <strong>{className(enrollment.classId)}</strong>
                      {enrollment.cancelledAt ? <Badge tone="neutral">Cancelled</Badge> : <StatusBadge status={enrollmentStatus} />}
                    </div>
                    <span>
                      {enrollment.endsOn
                        ? `${formatDate(enrollment.startsOn)} – ${formatDate(enrollment.endsOn)}`
                        : `From ${formatDate(enrollment.startsOn)}`}
                    </span>
                    {student.status === "ACTIVE" && !enrollment.cancelledAt && !enrollment.participationEndsAt && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}>
                      <Button
                        variant="secondary"
                        size="sm"
                        aria-label={`Edit dates for ${className(enrollment.classId)}`}
                        onClick={() => open({ kind: "edit", enrollment })}
                      >
                        Edit dates
                      </Button>
                      {/* An enrollment with a future end date can still be ended earlier. */}
                      {(!enrollment.endsOn || enrollment.endsOn >= today) && (
                        <Button
                          variant="danger"
                          size="sm"
                          aria-label={`End enrollment in ${className(enrollment.classId)}`}
                          onClick={() => open({ kind: "end", enrollment })}
                        >
                          End
                        </Button>
                      )}
                    </div>)}
                  </div>
                </Card>
              );
            })}
          </>
        )}

        {view.kind === "add" && !fixedClass && (
          <Select
            label="Class *"
            value={values.classId}
            error={errors.classId}
            onChange={(event) => change({ classId: event.target.value })}
            options={[
              { value: "", label: "Choose a class" },
              ...classes.map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
        )}

        {(view.kind === "add" || view.kind === "edit") && (
          <DatePicker
            label="Start date *"
            value={values.startsOn}
            error={errors.startsOn}
            onChange={(startsOn) => change({ startsOn })}
          />
        )}

        {(view.kind === "edit" || fixedClass) && errors.classId && <Banner tone="danger">{errors.classId}</Banner>}

        {view.kind === "end" && (
          <DatePicker
            label="Last day in class *"
            value={values.endsOn ?? ""}
            error={errors.endsOn}
            onChange={(endsOn) => change({ endsOn })}
          />
        )}

        {/* The end date is optional: a fixed-length course sets it now, an open one leaves it out. */}
        {(view.kind === "add" || view.kind === "edit") &&
          (values.endsOn ? (
            <>
              <DatePicker
                label="Last day in class"
                value={values.endsOn}
                error={errors.endsOn}
                onChange={(endsOn) => change({ endsOn })}
              />
              <div>
                <Button variant="secondary" size="sm" onClick={() => change({ endsOn: null })}>
                  Remove end date
                </Button>
              </div>
            </>
          ) : (
            <div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => change({ endsOn: values.startsOn || today })}
              >
                Set an end date
              </Button>
            </div>
          ))}
      </div>
    </Dialog>
  );
}
