import { useServerQuery, useServerAction } from "../../hooks/use-server-query";
import { useEffect, useLayoutEffect, useId, useImperativeHandle, useRef, useState, type Ref, type ReactNode } from "react";
import { Button, Card, ConfirmDialog, ToastRegion } from "../../components/ui";
import { ApiError } from "../../services/api";
import { feedbackTime, isSavedLesson, lessonNotes, type NoteStudent } from "../../services/lesson-note-service";
import "./lesson-notes.css";

const LIMIT = 2000;
function message(error: unknown, saving = false) {
  if (error instanceof ApiError) {
    if (error.status === 401) return "Sign in again to access feedback.";
    if ([403, 404].includes(error.status)) return "Access or enrollment changed. Reopen the lesson.";
    if (error.code === "NO_PRICING") return "Set a tuition price for this lesson date before saving feedback.";
    if (error.status === 409) return "This feedback has changed. Review the latest version before saving again.";
  }
  return saving ? "Couldn’t save your feedback. Please try again." : "Couldn’t load the feedback. Please try again.";
}

export type NoteGuard = { request: (next: () => void) => void; canLeave: () => boolean };
type FeedbackRow = { action?: ReactNode; editor?: ReactNode };
type RowKey = { participantId: string } | { studentId: string; enrollmentId: string };
type Props = {
  lessonId: string;
  guard: Ref<NoteGuard>;
  children?: (status: ReactNode, row: (key: RowKey) => FeedbackRow, extra: NoteStudent[]) => ReactNode;
  calendarParticipants?: ReadonlySet<string>;
  onSaved?: (student: NoteStudent) => void;
};

export function LessonNotes(props: Props) {
  // WM-55 fixtures and unsaved calendar events have no server identity.
  if (!isSavedLesson(props.lessonId)) return props.children?.(null, () => ({}), []) ?? null;
  return <Panel key={props.lessonId} {...props} />;
}

function Panel({ lessonId, guard, children, calendarParticipants, onSaved }: Props) {
  const id = useId();
  const query = useServerQuery(["lesson-notes", lessonId], () => lessonNotes.list(lessonId));
  const roster = query.data;
  const setRoster = query.setData;
  const mutate = useServerAction([["student-feedback", lessonId], ["search"]]);
  const [pending, setPending] = useState<() => void>();
  const confirmation = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<NoteStudent>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setError] = useState("");
  const error = actionError || (query.error ? message(query.error) : "");
  const [success, setSuccess] = useState<NoteStudent>();
  const [touched, setTouched] = useState(false);
  const [accessError, setAccessError] = useState("");
  const [unavailable, setUnavailable] = useState<Set<string>>(() => new Set());
  const denied = !!accessError || (!!editing && unavailable.has(editing.enrollmentId));
  const [conflict, setConflict] = useState(false);
  const [compare, setCompare] = useState(false);
  const locked = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const actions = useRef(new Map<string, HTMLDivElement>());
  const restore = useRef("");
  const dirty = !!editing && draft !== (editing.note?.text ?? "");
  const text = draft.trim();
  const count = [...text].length;
  const validation = count > LIMIT ? "Feedback cannot exceed 2,000 characters."
    : draft.includes("\0") ? "Remove the invalid character from your feedback."
    : !text && touched ? "Please enter your feedback." : "";
  const unchanged = text === (editing?.note?.text.trim() ?? "");
  const updated = editing?.note && feedbackTime(editing.noteUpdatedAt);
  function request(next: () => void) {
    if (locked.current || pending) return;
    if (dirty) setPending(() => next);
    else next();
  }
  useImperativeHandle(guard, () => ({ request, canLeave: () => !dirty && !busy }));

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    // Browser history traversal does not necessarily unload the SPA.
    function navigate(event: Event) {
      if (event.cancelable && !window.confirm("Discard unsaved feedback?")) event.preventDefault();
    }
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    window.addEventListener("beforeunload", warn);
    navigation?.addEventListener("navigate", navigate);
    return () => {
      window.removeEventListener("beforeunload", warn);
      navigation?.removeEventListener("navigate", navigate);
    };
  }, [dirty]);

  useLayoutEffect(() => {
    if (pending) confirmation.current?.querySelector("button")?.focus();
    else if (editing) field.current?.focus();
    else if (restore.current) {
      actions.current.get(restore.current)?.querySelector("button")?.focus();
      restore.current = "";
    }
  }, [editing, pending]);

  useEffect(() => {
    if (!pending) return;
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setPending(undefined);
      }
    }
    document.addEventListener("keydown", escape, true);
    return () => document.removeEventListener("keydown", escape, true);
  }, [pending]);

  function start() {
    locked.current = true;
    setBusy(true);
    setError("");
    setSuccess(undefined);
  }
  function finish() {
    locked.current = false;
    setBusy(false);
  }
  function close() {
    restore.current = editing!.enrollmentId;
    setEditing(undefined);
    setDraft("");
    setError("");
    setConflict(false);
    setCompare(false);
  }
  async function load() {
    if (locked.current) return;
    start();
    try {
      const current = (await query.refetch({ throwOnError: true })).data!;
      if (editing) {
        const latest = current.students.find(s => s.studentId === editing.studentId && s.enrollmentId === editing.enrollmentId);
        if (!latest) throw new ApiError(404, "Enrollment changed.");
        setEditing(latest);
        setConflict(false);
        setCompare(true);
      }
      setRoster(current);
    } catch (cause) {
      setError(message(cause));
    } finally {
      finish();
    }
  }
  async function save() {
    if (locked.current || !editing || !roster || conflict || unchanged || denied) return;
    if (!text || validation) {
      setError(validation || "Please enter your feedback.");
      field.current?.focus();
      return;
    }
    start();
    try {
      const saved = await mutate(() => lessonNotes.save(lessonId, editing!, text));
      onSaved?.(saved);
      setRoster({ ...roster, students: roster.students.map(s => s.studentId === saved.studentId ? saved : s) });
      close();
      setSuccess(saved);
    } catch (cause) {
      if (cause instanceof ApiError) {
        if (cause.status === 401 || cause.status === 403) setAccessError(message(cause));
        if (cause.status === 404) setUnavailable(previous => new Set(previous).add(editing.enrollmentId));
      }
      setConflict(cause instanceof ApiError && cause.status === 409 && cause.code !== "NO_PRICING");
      setError(message(cause, true));
    } finally {
      finish();
    }
  }

  // Join only by stable identities. Attendance owns ordering and row membership.
  const byParticipant = new Map(roster?.students.map(s => [s.participantId, s]));
  const byStudent = new Map(roster?.students.map(s => [s.studentId, s]));
  const duplicates = new Set<string>();
  const names = new Set<string>();
  for (const student of roster?.students ?? []) {
    if (names.has(student.studentName)) duplicates.add(student.studentName);
    names.add(student.studentName);
  }
  const nameOf = (student: NoteStudent) => duplicates.has(student.studentName)
    ? `${student.studentName} · ${student.enrollmentId.slice(-6)}` : student.studentName;

  function open(student: NoteStudent) {
    setError(accessError || (unavailable.has(student.enrollmentId) ? "Access or enrollment changed. Reopen the lesson." : ""));
    setCompare(false);
    setConflict(false);
    setTouched(false);
    setEditing(student);
    setDraft(student.note?.text ?? "");
    setSuccess(undefined);
  }

  const editor = editing && roster && <section id={id + "-editor"} aria-label="Note editor" className="lesson-notes">
    <h3><label htmlFor={id}>Feedback for {nameOf(editing)}</label></h3>
    <p id={id + "-visibility"}>This feedback will be visible to {nameOf(editing)}.</p>
    {updated && <p>Last updated · {updated}</p>}
    {compare && <div role="status">Latest saved note<p className="lesson-notes__latest">{editing.note?.text ?? "No note"}</p>
      Review your draft before saving.</div>}
    <textarea id={id} ref={field} value={draft} rows={4} readOnly={busy || !!pending}
      aria-invalid={!!validation || (!text && !!error)}
      aria-describedby={`${id}-visibility ${id}-help ${id}-error`}
      placeholder="Share progress, areas for improvement or next steps..."
      onBlur={() => setTouched(true)}
      onChange={event => { setTouched(true); setDraft(event.target.value); if (!conflict && !denied) setError(""); }} />
    <div role="alert" id={id + "-error"}>{error || validation}</div>
    <div className="lesson-notes__row">
      <span id={id + "-help"}>{count.toLocaleString("en-US")} / 2,000</span>
      {!pending && <div className="feedback-buttons">
        <Button variant="ghost" disabled={busy} onClick={() => request(close)}>Cancel</Button>
        <Button disabled={busy || denied || (!conflict && (unchanged || !!validation))} onClick={conflict ? load : save}>
          {busy ? conflict ? "Loading…" : "Saving…" : conflict ? "Check latest" :
            error && !denied && text && !validation ? "Retry save" : "Save note"}
        </Button>
      </div>}
    </div>
    {busy && <span className="pw-visually-hidden" role="status">{conflict ? "Loading feedback…" : "Saving feedback…"}</span>}
    {pending && <div ref={confirmation}>
      <ConfirmDialog inline open title="Discard unsaved feedback?" body="Your changes to this note will be lost."
        confirmLabel="Discard changes" cancelLabel="Keep editing" tone="danger"
        onCancel={() => setPending(undefined)}
        onConfirm={() => { setPending(undefined); pending(); }} />
    </div>}
  </section>;

  function row(key: RowKey): FeedbackRow {
    const student = "studentId" in key ? byStudent.get(key.studentId) : byParticipant.get(key.participantId);
    if (!student || ("enrollmentId" in key && key.enrollmentId !== student.enrollmentId)) return {};
    const label = student.note ? "Edit note" : "Add note";
    const expanded = editing?.enrollmentId === student.enrollmentId;
    const action = <div className="feedback-action"
      ref={node => { if (node) actions.current.set(student.enrollmentId, node); else actions.current.delete(student.enrollmentId); }}>
      {duplicates.has(student.studentName) && <small>Enrollment · {student.enrollmentId.slice(-6)}</small>}
      <Button variant="ghost" size="sm" icon="edit" disabled={busy || !!pending}
        aria-expanded={expanded} aria-controls={expanded ? id + "-editor" : undefined}
        aria-label={`${label} for ${nameOf(student)}`}
        onClick={() => expanded ? field.current?.focus() : request(() => open(student))}>{label}</Button>
    </div>;
    const savedTime = success && feedbackTime(success.noteUpdatedAt);
    const confirmation = success?.enrollmentId === student.enrollmentId && (
      <ToastRegion inline toasts={[{ id: "feedback", title: `Feedback saved for ${success.studentName}.`,
        body: savedTime ? `Last updated · ${savedTime}` : undefined, tone: "success" }]}
        autoDismissMs={3500} onDismiss={() => setSuccess(undefined)} />
    );
    return { action, editor: expanded ? editor : confirmation };
  }

  const status = !roster ? <div className="feedback-control">
    {error ? <><span role="alert">{error}</span>
      <Button variant="secondary" size="sm" onClick={load}>Retry loading feedback</Button></>
      : <span role="status">Loading feedback…</span>}
  </div> : !roster.students.length && <p role="status">No eligible students for this lesson.</p>;
  const extra = roster?.students.filter(s => !children || (calendarParticipants &&
    (!s.participantId || !calendarParticipants.has(s.participantId)))) ?? [];
  return <>
    {children ? children(status, row, extra) : <>
      {status}
      {roster && <Card padding="sm">
        <p>{roster.className} · {feedbackTime(roster.startsAt)} · {roster.topic}</p>
        <p>Tutor · {roster.tutorName}</p>
        {extra.map(student => {
          const item = row(student);
          return <div key={student.enrollmentId}>
            <strong>{student.studentName}</strong>{item.action}{item.editor}
          </div>;
        })}
      </Card>}
    </>}
  </>;
}
