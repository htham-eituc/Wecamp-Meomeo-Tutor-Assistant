import { useServerAction } from "../../hooks/use-server-query";
import { reconcileFeedback, remapDraft } from "../lesson-notes/attendance-feedback";
import type { NoteStudent } from "../../services/lesson-note-service";
import { LessonNotes, type NoteGuard } from "../lesson-notes/lesson-notes";
import { Link } from "react-router-dom";
import { ApiError } from "../../services/api";
import { attendanceError } from "./service";
import { useEffect, useState, useRef } from "react";
import { PageHeader } from "../../components/common/page-header";
import {
  Avatar,
  Badge,
  type BadgeTone,
  Banner,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Dialog,
  SegmentedControl,
} from "../../components/ui";
import { TUITION_POLICY_LABELS } from "../../services/class-service";
import {
  draftFor,
  handoff,
  noShowPolicy,
  tuitionLabel,
  readOnly,
  statuses,
  type Draft,
  type Lesson,
  type Mark,
} from "./rules";
import { compareStudents } from "./matrix";
import type { AttendanceService } from "./service";

export function Delivery({ lesson }: { lesson: Lesson }) {
  return (
    <Badge
      tone={
        lesson.status === "Completed" ? "success" : lesson.status === "Scheduled" ? "accent" : "neutral"
      }
    >
      {lesson.status}
    </Badge>
  );
}

const markTones: Record<Mark, BadgeTone> = {
  Pending: "accent",
  Present: "success",
  Absent: "danger",
  "No-show": "warning",
};

const drafts = new WeakMap<Lesson, Draft>();
const options = statuses.map((value) => ({ value, label: value }));
type Props = {
  lesson: Lesson;
  service: AttendanceService;
  now: Date;
  back: () => void;
  onSaved: (lesson: Lesson) => void;
  reload: () => void;
  studentId?: string;
};
export function LessonDetail({ lesson: l, now, service, back, onSaved, reload, studentId }: Props) {
  const mutate = useServerAction([["attendance", "list"], ["calendar"], ["billing"], ["dashboard"], ["search"]]);
  const feedback = useRef(new Map<string, NoteStudent>());
  const noteGuard = useRef<NoteGuard>(null);
  const reason = readOnly(l, now);
  const completed = l.status === "Completed";
  const heading = useRef<HTMLElement>(null);
  const selectedRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    (selectedRow.current ?? heading.current)?.focus();
  }, [studentId]);
  const [editing, edit] = useState(() => !completed || drafts.has(l));
  const [draft, setDraft] = useState(() => drafts.get(l) ?? draftFor(l));
  const [success, notify] = useState("");
  const [error, fail] = useState("");
  const [stale, setStale] = useState(false);
  const [busy, saving] = useState(false);
  const submitting = useRef(false);
  const [discard, ask] = useState<"back" | "cancel">();
  const [absence, select] = useState<ReturnType<typeof handoff>>();
  const dirty = draft.delivered !== completed || l.roster.some((p) => draft.marks[p.id] !== p.mark);
  const pending = l.roster.filter((p) => draft.marks[p.id] === "Pending").length;
  const editable = editing && !reason && !stale;
  const canMark = (p: Lesson["roster"][number]) => !p.linkedMakeUp && !p.source?.markLockReason;
  const billed = l.roster.some(p => p.source?.markLockReason === "FINANCIAL_CONFLICT");
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function update(next: Draft) {
    if (busy || stale) return;
    drafts.set(l, next);
    setDraft(next);
    fail("");
    notify("");
  }
  function leave(where: "back" | "cancel") {
    ask(undefined);
    if ((where === "back" || !completed) && noteGuard.current) {
      noteGuard.current.request(() => finishLeaving(where));
    } else finishLeaving(where);
  }
  function discardAndReload() {
    drafts.delete(l);
    reload();
  }
  function finishLeaving(where: "back" | "cancel") {
    drafts.delete(l);
    ask(undefined);
    fail("");
    setDraft(draftFor(l));
    if (where === "back" || !completed) back();
    else edit(false);
  }
  async function save() {
    if (submitting.current || !dirty || !editable) return;
    submitting.current = true;
    saving(true);
    fail("");
    notify("");
    try {
      const current = await reconcileFeedback(service, l, feedback.current);
      const saved = await mutate(() => service.save(current, remapDraft(l, current, draft)));
      feedback.current.clear();
      drafts.delete(l);
      onSaved(saved);
      setDraft(draftFor(saved));
      edit(false);
      heading.current?.focus();
      notify(
        completed
          ? "Corrections saved."
          : saved.status === "Completed"
            ? "Attendance saved and delivery confirmed."
            : "Attendance saved. Lesson remains scheduled.",
      );
    } catch (err) {
      setStale(err instanceof ApiError && [
        "STALE_REVISION", "INVALID_ROSTER", "FINANCIAL_CONFLICT", "MAKEUP_CONFLICT",
        "ARCHIVED_STUDENT", "INVALID_STATE", "EMPTY_ROSTER",
      ].includes(err.code ?? ""));
      fail(attendanceError(err, "Could not save attendance. Your changes are still here."));
    } finally {
      submitting.current = false;
      saving(false);
    }
  }
  return (
    <section ref={heading} tabIndex={-1} aria-label={l.name + " attendance"} className="attendance">
      <div className="att-between">
        <Button
          variant="ghost"
          icon="chevron-left"
          disabled={busy}
          onClick={() => (dirty ? ask("back") : leave("back"))}
        >
          Attendance
        </Button>
        <Delivery lesson={l} />
      </div>
      <PageHeader title={l.name} />
      {success && <Banner tone="success">{success}</Banner>}
      {reason && <Banner>{reason}</Banner>}
      {l.includedFor ? (
        <Banner>Included make-up · No additional prepaid session will be used.</Banner>
      ) : (
        <small>
          {TUITION_POLICY_LABELS[l.policy]} · No-show: {noShowPolicy[l.policy]}. No-show never uses a
          prepaid session.
        </small>
      )}
      {!!l.roster.length && (
        <LessonNotes lessonId={l.id} guard={noteGuard}
          onSaved={student => feedback.current.set(student.enrollmentId, student)}>{(status, row) => (
        <Card padding="none">
          <div className="att-between att-pad">
            <strong aria-live="polite">
              {l.roster.length - pending} of {l.roster.length} marked · {pending} pending
            </strong>
            {editable && l.roster.length > 1 && (
              <Button
                variant="secondary"
                disabled={busy || !l.roster.some(p => canMark(p) && draft.marks[p.id] === "Pending")}
                onClick={() => {
                  const marks = { ...draft.marks };
                  for (const p of l.roster) if (canMark(p) && marks[p.id] === "Pending") marks[p.id] = "Present";
                  update({ ...draft, marks });
                }}
              >
                Mark remaining students present
              </Button>
            )}
          </div>
          {status && <div className="att-note-tools">{status}</div>}
          {l.roster.toSorted(compareStudents).map((p) => {
            const mark = draft.marks[p.id];
            const link = handoff(l, p);
            const item = row({ studentId: p.studentId, enrollmentId: p.enrollmentId });
            const label = completed && !editing && p.source ? tuitionLabel(l.policy, p.source) : null;
            return (
              <div key={p.enrollmentId} className={item.editor ? "feedback-selected" : undefined}>
              <div
                className="att-person att-pad"
                tabIndex={-1}
                ref={studentId === p.studentId ? selectedRow : undefined}
              >
                <div className="att-name">
                  <Avatar name={p.name} />
                  <div>
                    <strong>{p.name}</strong>
                    {item.action}
                    {p.linkedMakeUp && (
                      <small>
                        This absence is linked to a make-up. Resolve that booking before changing it.
                      </small>
                    )}
                    {p.source?.markLockReason === "ARCHIVED_STUDENT" && <small>Archived student · marking unavailable.</small>}
                    {p.source?.markLockReason === "FINANCIAL_CONFLICT" && <small>Already billed · attendance locked.</small>}
                    {label && <small>{label}</small>}
                    {p.source && (p.source.prepaidCovered || p.source.prepaidRemaining !== null) && (
                      <small>
                        {p.source.prepaidCovered ? "One prepaid session used."
                          : l.policy === "PREPAID_PACKAGE" && p.source.prepaidRemaining === 0
                            ? "No credits left. Renew the package." : "No prepaid session used."}
                        {p.source.prepaidRemaining !== null && " Remaining: " + p.source.prepaidRemaining}
                      </small>
                    )}
                  </div>
                </div>
                {editable && canMark(p) ? (
                  <fieldset
                    disabled={busy}
                    onKeyDown={(e) => {
                      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
                      e.preventDefault();
                      const index =
                        (statuses.indexOf(mark) +
                          (e.key === "ArrowLeft" || e.key === "ArrowUp" ? 3 : 1)) %
                        4;
                      e.currentTarget.querySelectorAll("button")[index].focus();
                      update({ ...draft, marks: { ...draft.marks, [p.id]: statuses[index] } });
                    }}
                  >
                    <SegmentedControl
                      aria-label={p.name}
                      options={options}
                      value={mark}
                      onChange={(v) =>
                        update({ ...draft, marks: { ...draft.marks, [p.id]: v as Mark } })
                      }
                    />
                  </fieldset>
                ) : (
                  <div className="att-name">
                    <Badge tone={markTones[mark]}>{mark}</Badge>
                    {!editing && !stale && link && (
                      <Button variant="secondary" onClick={() => noteGuard.current ? noteGuard.current.request(() => select(link)) : select(link)}>
                        Schedule make-up
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {item.editor}
              </div>
            );
          })}
        </Card>
        )}</LessonNotes>
      )}
      {editable && !completed && (
        <>
          {pending > 0 && (
            <Banner tone="warning">
              {pending} still pending. Confirming delivery leaves these students pending for later
              correction.
            </Banner>
          )}
          <Checkbox
            label="I confirm this lesson was delivered"
            hint="Leave unchecked to save attendance without completing the lesson."
            disabled={busy || billed}
            checked={draft.delivered}
            onChange={(e) => update({ ...draft, delivered: e.target.checked })}
          />
        </>
      )}
      {error && <Banner tone="danger">{error}</Banner>}
      {stale && <Button onClick={() => noteGuard.current ? noteGuard.current.request(discardAndReload) : discardAndReload()}>Discard draft and reload latest</Button>}
      {!reason && !stale && (
        <div className="att-actions">
          {editable ? (
            <>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => (dirty ? ask("cancel") : leave("cancel"))}
              >
                Cancel
              </Button>
              <Button disabled={!dirty || busy} loading={busy} onClick={save}>
                {error ? "Retry" : completed ? "Save corrections" : "Save attendance"}
              </Button>
            </>
          ) : (
            <Button
              onClick={() => {
                selectedRow.current?.focus();
                edit(true);
                notify("");
              }}
            >
              {completed ? "Correct attendance" : "Continue marking"}
            </Button>
          )}
        </div>
      )}
      <ConfirmDialog
        open={!!discard}
        title="Discard unsaved changes?"
        body="Your last saved attendance will be kept."
        tone="danger"
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onCancel={() => ask(undefined)}
        onConfirm={() => discard && leave(discard)}
      />
      <Dialog
        open={!!absence}
        title="Schedule make-up"
        onClose={() => select(undefined)}
        footer={<Button onClick={() => select(undefined)}>Close</Button>}
      >
        {absence && (
          <>
            <strong>
              {l.roster.find((p) => p.id === absence.participantId)?.name} · {l.name}
            </strong>
            <p>
              {l.date} · {l.time} · Absent
            </p>
            <Link to={"/tutor/calendar?calendarDate=" + l.date} state={absence}>Open original lesson in Calendar</Link>
          </>
        )}
      </Dialog>
    </section>
  );
}
