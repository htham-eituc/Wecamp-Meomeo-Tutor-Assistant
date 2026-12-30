import { useRef, useState } from "react";
import {
  Avatar, Badge, Banner, Button, Card, Checkbox, DatePicker, Dialog, FieldRow, Icon, RadioGroup, Select,
  StatusBadge, Table, TextField, TimePicker,
} from "../../components/ui";
import { addDays, formatDMY, parseISO, toISO } from "../../lib/date";
import { formatVND } from "../../lib/format";
import {
  availableMakeupStudents, booksAvailability, buildPreview, canChargeMakeupSeparately, classRosterCount, CLASSES,
  conflictsFor, DAYS, defaultsToRepeat, initialDraft, schedulingUnit,
  type Draft, type Lesson, type Mode, type SchedulingClass,
} from "./schedule-model";

type Props = {
  mode: Mode;
  date: string;
  time?: string;
  original?: Lesson;
  lessons: Lesson[];
  classes?: SchedulingClass[];
  busy?: boolean;
  onPreview?: (draft: Draft) => Promise<void>;
  onClose: () => void;
  onSave: (lessons: Lesson[], mode: Mode, draft: Draft, requestId: string) => void | Promise<void>;
};
const TITLES: Record<Mode, string> = {
  create: "Schedule lessons", reschedule: "Reschedule lesson", makeup: "Schedule make-up lesson",
};
export function ScheduleEditor({ mode, date, time, original, lessons, classes = CLASSES, busy = false, onPreview, onClose, onSave }: Props) {
  const [draft, setDraft] = useState<Draft>(() => {
    const initial = initialDraft(date, original, classes.filter(item => item.status !== "ARCHIVED" && item.status !== "COMPLETED"));
    if (mode === "makeup" && original) {
      initial.date = toISO(addDays(parseISO(original.date), 1));
      initial.students = availableMakeupStudents(original, lessons).slice(0, 1);
    }
    if (time) { initial.start = time; initial.end = `${String(Number(time.slice(0, 2)) + 1).padStart(2, "0")}:00`; }
    if (mode === "create") {
      const picked = classes.find((item) => item.id === initial.classId);
      initial.repeat = defaultsToRepeat(picked?.classType);
      if (picked?.classType === "COURSE") {
        initial.ending = "count";
        initial.count = Math.max(1, (picked.totalSessions ?? 0) - classRosterCount(lessons, initial.classId));
      }
    }
    return initial;
  });
  const [reviewing, setReviewing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const pending = useRef(false);
  const request = useRef<{ key: string; id: string } | null>(null);
  const preview = buildPreview(draft, mode, lessons, original, classes);
  const conflicts = conflictsFor(preview.lessons, lessons);
  const canChargeSeparately = canChargeMakeupSeparately(classes.find(item => item.id === draft.classId)?.tuitionPolicy);
  const eligibleStudents = original ? availableMakeupStudents(original, lessons) : [];
  const conflictIds = new Set(conflicts.map(({ lesson }) => lesson.id));
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setReviewing(false);
    setSaveError("");
  };
  const activeClass = classes.find((item) => item.id === draft.classId);
  const activeType = activeClass?.classType;
  // A make-up or reschedule is always a lesson; only new scheduling takes the type's own noun.
  const unit = mode === "create" ? schedulingUnit(activeType) : "lesson";
  const plural = (count: number) => `${count} ${unit}(s)`;
  const scheduledCount = classRosterCount(lessons, draft.classId);
  const courseRemaining = activeType === "COURSE" ? (activeClass?.totalSessions ?? 0) - scheduledCount : null;
  // Picking a class resets recurrence to what that type needs (a course is a fixed-length series,
  // a workshop a single event, fixed classes default to weekly).
  function changeClass(classId: string) {
    const picked = classes.find((item) => item.id === classId);
    setDraft((current) => ({
      ...current,
      classId,
      repeat: defaultsToRepeat(picked?.classType),
      ...(picked?.classType === "COURSE"
        ? { ending: "count", count: Math.max(1, (picked.totalSessions ?? 0) - classRosterCount(lessons, classId)) }
        : {}),
    }));
    setReviewing(false);
    setSaveError("");
  }
  const title = mode !== "create" ? TITLES[mode]
    : booksAvailability(activeType) ? "Open availability"
    : activeType === "WORKSHOP" ? "Schedule workshop event" : "Schedule lessons";
  async function review() {
    if (pending.current || checking || busy) return;
    setSaveError("");
    if (!preview.error && !conflicts.length && mode === "create" && onPreview) {
      setChecking(true);
      try { await onPreview(draft); }
      catch (error) { setSaveError(error instanceof Error ? error.message : "Unable to check the schedule. Retry preview."); return; }
      finally { setChecking(false); }
    }
    setReviewing(true);
  }
  async function confirm() {
    if (busy || pending.current || preview.error || conflicts.length || !preview.lessons.length) return;
    const key = JSON.stringify({ draft, mode, originalId: original?.id });
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    pending.current = true; setSaving(true); setSaveError("");
    try { await onSave(preview.lessons, mode, draft, request.current.id); }
    catch (error) { setSaveError(error instanceof Error ? error.message : "Unable to save the lesson. Retry to confirm the same request."); }
    finally { pending.current = false; setSaving(false); }
  }
  return <Dialog open size="lg" title={title}
    description={reviewing ? "Review all affected lessons before confirming." : `Choose a time, then preview ${unit}s and check conflicts.`}
    onClose={() => { if (!pending.current && !checking) onClose(); }}
    footer={<>
      <Button variant="secondary" disabled={saving || checking} onClick={reviewing ? () => setReviewing(false) : onClose}>{reviewing ? "Back to edit" : "Discard"}</Button>
      {reviewing
        ? <Button loading={saving} disabled={busy || saving || Boolean(preview.error) || conflicts.length > 0 || !preview.lessons.length}
            onClick={confirm}>Confirm {plural(preview.lessons.length)}</Button>
        : <Button loading={checking} disabled={busy || checking} onClick={review}>Preview & check conflicts</Button>}
    </>}>
    {saveError && <Banner tone="danger" title="Unable to save schedule">{saveError}</Banner>}
    {!reviewing ? <>
      {mode === "create" ? <Select label="Class" value={draft.classId}
        onChange={(event) => changeClass(event.target.value)}
        options={classes.filter(item => item.status !== "ARCHIVED" && item.status !== "COMPLETED").map((item) => ({ value: item.id, label: item.name }))} />
        : <Card padding="md" className="pw-radios">
          <div className="pw-stat__top">
            <div className="pw-table__session"><Icon name="book" /><h3 className="heading">{classes.find((item) => item.id === draft.classId)?.name}</h3></div>
            <Badge>Original lesson</Badge>
          </div>
          <div className="pw-table__session">
            <Badge icon="calendar">{original && formatDMY(parseISO(original.date))}</Badge>
            <Badge icon="clock">{original?.start}–{original?.end}</Badge>
          </div>
        </Card>}
      {mode === "reschedule" && original?.seriesId && <RadioGroup legend="Apply changes to" value={draft.scope}
        onChange={(value) => update("scope", value)} options={[
          { value: "one", label: "This lesson only" },
          { value: "future", label: "This and following lessons", hint: "Shift upcoming lessons in this series by the same number of days. Completed and cancelled lessons stay unchanged." },
        ]} />}
      {mode === "makeup" && <>
        <Card padding="md" className="pw-radios">
          <div className="pw-stat__top">
            <div className="pw-table__session"><Icon name="users" /><h3 className="heading">Make-up student</h3></div>
            <Badge icon="check">{draft.students.length} selected</Badge>
          </div>
          <div className="pw-stat__top">
            <p className="pw-label">Choose one student with a recorded absence</p>
          </div>
          <fieldset className="pw-fieldset">
            <legend className="pw-visually-hidden">Students with recorded absences</legend>
            <div className="pw-radios">
              {eligibleStudents.map((student) => <Card key={student} padding="sm"
                tone={draft.students.includes(student) ? "sunken" : "default"} className="pw-stat__top">
                <div className="pw-table__session"><Avatar avatarPath={original?.participants?.filter((p) => p.studentName === student).length === 1 ? original.participants.find((p) => p.studentName === student)?.avatarPath : null} name={student} size="sm" /><strong>{student}</strong></div>
                <div className="pw-table__session">
                  <StatusBadge status="absent" />
                  <Checkbox label={draft.students.includes(student) ? "Selected" : "Select"} aria-label={student}
                    checked={draft.students.includes(student)} onChange={(event) => update("students", event.target.checked
                      ? [student] : [])} />
                </div>
              </Card>)}
              {!eligibleStudents.length && <p>All recorded absences already have a make-up lesson.</p>}
            </div>
          </fieldset>
          <div className="pw-table__session"><Icon name="repeat" size={16} /><p className="page-header__desc">One student per make-up lesson. Original attendance stays unchanged.</p></div>
        </Card>
      </>}
      <DatePicker label={mode === "create" ? "Start date" : "New date"} value={draft.date} min={mode === "makeup" && original ? toISO(addDays(parseISO(original.date), 1)) : undefined} onChange={(value) => update("date", value)} />
      <FieldRow>
      <TimePicker label="Start time" value={draft.start} onChange={(value) => update("start", value)} />
      <TimePicker label="End time" value={draft.end} onChange={(value) => update("end", value)} />
      </FieldRow>
      {mode === "create" && activeType === "WORKSHOP" &&
        <p className="page-header__desc">A workshop is a single event. Schedule any further events separately.</p>}
      {mode === "create" && booksAvailability(activeType) &&
        <p className="page-header__desc">These are open slots students book for a private lesson. Repeat them to open a weekly window.</p>}
      {mode === "create" && activeType === "COURSE" &&
        <p className="page-header__desc">A course runs on a fixed weekly schedule. {scheduledCount} of {activeClass?.totalSessions ?? 0} sessions scheduled.</p>}
      {mode === "create" && activeType !== "WORKSHOP" && <>
        {activeType !== "COURSE" &&
          <Checkbox label="Repeat weekly" checked={draft.repeat} onChange={(event) => update("repeat", event.target.checked)} />}
        {draft.repeat && <>
          <fieldset className="pw-fieldset"><legend className="pw-visually-hidden">Repeat on</legend>
            <div className="pw-radios">
            <span className="pw-label" aria-hidden="true">Repeat on</span>
            <div className="pw-radios pw-radios--inline">{DAYS.map((day, index) => <Checkbox key={day} label={day}
              checked={draft.weekdays.includes(index)} onChange={(event) => update("weekdays", event.target.checked
                ? [...draft.weekdays, index] : draft.weekdays.filter((value) => value !== index))} />)}</div>
            </div>
          </fieldset>
          {activeType === "COURSE"
            ? <TextField label="Number of sessions" type="number" value={Math.max(0, courseRemaining ?? 0)} disabled
                hint="Fixed by the course's total sessions." />
            : <FieldRow className="pw-field-row--compact-end">
              <RadioGroup legend="Series ends" value={draft.ending} onChange={(value) => update("ending", value)}
                options={[{ value: "count", label: `After a number of ${unit}s` }, { value: "date", label: "On a date" }]} />
              {draft.ending === "count" ? <TextField label={`Number of ${unit}s`} type="number" min={1} max={104} value={draft.count}
                onChange={(event) => update("count", Number(event.target.value))} />
                : <DatePicker label="End date" min={draft.date} value={draft.until} onChange={(value) => update("until", value)} />}
            </FieldRow>}
        </>}
      </>}
      {mode === "makeup" && <>
        <RadioGroup legend="Make-up fee" value={draft.fee} onChange={(value) => { if (value === "included" || canChargeSeparately) update("fee", value as Draft["fee"]); }} options={[
          { value: "included", label: "Included in existing fee", hint: "No additional charge or prepaid session deduction." },
          { value: "additional", label: "Charge separately", disabled: !canChargeSeparately, hint: canChargeSeparately ? undefined : "This class allows included make-ups only." },
        ]} />
        {canChargeSeparately && draft.fee === "additional" && <TextField label="Additional fee per student (VND)" type="number" min={1} value={draft.amount}
          onChange={(event) => update("amount", event.target.value)} />}
      </>}
      {mode !== "create" && <TextField label="Reason / note (optional)" multiline value={draft.reason}
        onChange={(event) => update("reason", event.target.value)} />}
    </> : <>
      {preview.error ? <Banner tone="danger" title="Check lesson details">{preview.error}</Banner> : <>
        <Banner tone={conflicts.length ? "warning" : "success"} title={conflicts.length ? "Schedule conflicts found" : "No schedule conflicts"}>
          {conflicts.length ? "Choose another date or time before confirming. No changes have been applied." : `${plural(preview.lessons.length)} ready to confirm.`}
        </Banner>
        {conflicts.map(({ lesson, other }) => <Banner tone="warning" key={`${lesson.id}-${other.id}`}>
          {formatDMY(parseISO(lesson.date))} {lesson.start}–{lesson.end} overlaps {other.student}, {other.start}–{other.end}.
        </Banner>)}
        <Table caption="Lesson preview" rowKey="id" rows={preview.lessons} columns={[
          { key: "date", header: "Date", render: (lesson) => formatDMY(parseISO(lesson.date)) },
          { key: "time", header: "Time", render: (lesson) => `${lesson.start}–${lesson.end}` },
          { key: "student", header: "Class / student", strong: true },
          { key: "check", header: "Availability", render: (lesson) => <StatusBadge status={conflictIds.has(lesson.id) ? "declined" : "approved"} /> },
        ]} />
        {mode === "makeup" && <Card padding="sm" tone="sunken" className="pw-radios">
          <p><strong>Selected student</strong></p>
          <ul>{draft.students.map((student) => <li key={student}>{student}</li>)}</ul>
          <p><strong>Fee confirmation</strong></p>
          <p>{draft.fee === "included"
            ? "Included in the existing fee for the selected student. No additional prepaid session is consumed."
            : `${formatVND(Number(draft.amount))} per student × ${draft.students.length} students. Total: ${formatVND(Number(draft.amount) * draft.students.length)}.`}</p>
        </Card>}
        {draft.reason && <p>Note: {draft.reason}</p>}
      </>}
    </>}
  </Dialog>;
}
