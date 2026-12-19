import { useEffect, useState, useRef } from "react";
import { PageHeader } from "../../components/common/page-header";
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Dialog,
  SegmentedControl,
} from "../../components/ui";
import { parseISO } from "../../lib/date";
import {
  consumes,
  draftFor,
  handoff,
  noShowPolicy,
  readOnly,
  statuses,
  type Draft,
  type Lesson,
  type Mark,
} from "./rules";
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

const drafts = new WeakMap<Lesson, Draft>();
const options = statuses.map((value) => ({ value, label: value }));
type Props = {
  lesson: Lesson;
  service: AttendanceService;
  now: Date;
  back: () => void;
  onSaved: (l: Lesson) => void;
};
export function LessonDetail({ lesson: l, now, service, back, onSaved }: Props) {
  const reason = readOnly(l, now);
  const completed = l.status === "Completed";
  const heading = useRef<HTMLElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const [editing, edit] = useState(() => !completed || drafts.has(l));
  const [draft, setDraft] = useState(() => drafts.get(l) ?? draftFor(l));
  const [success, notify] = useState("");
  const [error, fail] = useState("");
  const [busy, saving] = useState(false);
  const submitting = useRef(false);
  const [discard, ask] = useState<"back" | "cancel">();
  const [absence, select] = useState<ReturnType<typeof handoff>>();
  const dirty = draft.delivered !== completed || l.roster.some((p) => draft.marks[p.id] !== p.mark);
  const pending = l.roster.filter((p) => draft.marks[p.id] === "Pending").length;
  const editable = editing && !reason;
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
    if (busy) return;
    drafts.set(l, next);
    setDraft(next);
    fail("");
    notify("");
  }
  function leave(where: "back" | "cancel") {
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
    try {
      const saved = await service.save(l, draft);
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
      fail(err instanceof Error ? err.message : "Could not save attendance.");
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
      <PageHeader
        title={l.name}
        description={
          parseISO(l.date).toLocaleDateString("en-GB", { dateStyle: "long" }) +
          " · " +
          l.time +
          " · " +
          l.kind
        }
      />
      {success && <Banner tone="success">{success}</Banner>}
      {reason && <Banner>{reason}</Banner>}
      {l.includedFor ? (
        <Banner>Included make-up · No additional prepaid session will be used.</Banner>
      ) : (
        <small>
          {l.policy} · No-show: {noShowPolicy[l.policy]}. No-show never uses a prepaid session.
        </small>
      )}
      {!!l.roster.length && (
        <Card padding="none">
          <div className="att-between att-pad">
            <strong aria-live="polite">
              {l.roster.length - pending} of {l.roster.length} marked · {pending} pending
            </strong>
            {editable && l.roster.length > 1 && (
              <Button
                variant="secondary"
                disabled={!pending || busy}
                onClick={() => {
                  const marks = { ...draft.marks };
                  for (const p of l.roster) if (marks[p.id] === "Pending") marks[p.id] = "Present";
                  update({ ...draft, marks });
                }}
              >
                Mark remaining students present
              </Button>
            )}
          </div>
          {l.roster.map((p) => {
            const mark = draft.marks[p.id];
            const link = handoff(l, p);
            return (
              <div key={p.id} className="att-person att-pad">
                <div className="att-name">
                  <Avatar name={p.name} />
                  <div>
                    <strong>{p.name}</strong>
                    {p.linkedMakeUp && (
                      <small>
                        This absence is linked to a make-up. Resolve that booking before changing it.
                      </small>
                    )}
                    {p.prepaid && !l.includedFor && (
                      <small>
                        {consumes(l, p) ? "One prepaid session used." : "No prepaid session used."}{" "}
                        {editable &&
                          draft.delivered &&
                          (mark === "Present") !== consumes(l, p) &&
                          (mark === "Present"
                            ? "Saving uses one session."
                            : "Saving restores one session.")}
                      </small>
                    )}
                  </div>
                </div>
                {editable && !p.linkedMakeUp ? (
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
                    <Badge
                      tone={mark === "Present" ? "success" : mark === "Absent" ? "danger" : "warning"}
                    >
                      {mark}
                    </Badge>
                    {!editing && link && (
                      <Button variant="secondary" onClick={() => select(link)}>
                        Schedule make-up
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </Card>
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
            disabled={busy}
            checked={draft.delivered}
            onChange={(e) => update({ ...draft, delivered: e.target.checked })}
          />
        </>
      )}
      {error && <Banner tone="danger">{error}</Banner>}
      {!reason && (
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
            <p>Scheduling is currently unavailable. No make-up has been created.</p>
          </>
        )}
      </Dialog>
    </section>
  );
}
