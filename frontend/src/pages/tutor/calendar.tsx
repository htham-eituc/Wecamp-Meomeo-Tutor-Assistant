import { CalendarPanel } from "../../features/scheduling/calendar-panel";
import { LessonAgenda } from "../../features/scheduling/lesson-agenda";
import { useCalendarPeriod } from "../../features/scheduling/use-calendar-period";
import { useEffect, useRef, useState } from "react";
import { PageHeader } from "../../components/common/page-header";
import {
  Banner, Button, Card, Dialog, RadioGroup, Table, TextField, ToastRegion,
  type CalendarSession, type ToastItem,
} from "../../components/ui";
import { addDays, formatDMY, parseISO, toISO } from "../../lib/date";
import { LessonDetails } from "../../features/scheduling/lesson-details";
import { ScheduleEditor } from "../../features/scheduling/schedule-editor";
import { attendanceSummary, affectedLessons, lessonStudents, type Draft, type Lesson, type Mode, type SchedulingClass } from "../../features/scheduling/schedule-model";

import { fetchClasses } from "../../services/class-service";
import { cancelCalendarLesson, fetchCalendar, fetchLessonHistory, previewCalendarSchedule, saveCalendarLesson } from "../../services/scheduling-service";

function restoredCalendarDate() {
  const value = new URL(window.location.href).searchParams.get("calendarDate");
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(+parseISO(value)) && toISO(parseISO(value)) === value ? value : toISO(new Date());
}
function restoredCalendarView() {
  const value = new URL(window.location.href).searchParams.get("calendarView");
  return value === "month" || value === "year" ? value : "week";
}
function rememberCalendar(key: "calendarDate" | "calendarView", value: string) {
  const url = new URL(window.location.href);
  url.searchParams.set(key, value);
  window.history.replaceState(window.history.state, "", url);
}
type Editor = { mode: Mode; original?: Lesson; date: string; time?: string };
export function CalendarPage({ initialLessonId }: { initialLessonId?: string } = {}) {
  const [entries, setEntries] = useState<Lesson[]>([]);
  // Open slots still block conflicting schedules, but are not teaching sessions.
  const lessons = entries.filter(lesson => !lesson.availability);
  const [classes, setClasses] = useState<SchedulingClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("meodesk-class-updates");
    channel.onmessage = () => setReload(value => value + 1);
    return () => channel.close();
  }, []);
  const [savingCancel, setSavingCancel] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const cancelPending = useRef(false);
  const cancelRequest = useRef<{ key: string; id: string } | null>(null);
  const period = useCalendarPeriod(restoredCalendarDate, restoredCalendarView, rememberCalendar);
  const { date, periodStart, periodEnd, startDate, endDate, changeCalendarDate } = period;
  const [selectedId, setSelectedId] = useState<string | undefined>(initialLessonId);
  const [editor, setEditor] = useState<Editor>();
  const [cancelling, setCancelling] = useState(false);
  const [cancelScope, setCancelScope] = useState("one");
  const [reason, setReason] = useState("");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const selected = lessons.find((lesson) => lesson.id === selectedId);
  // Fetch the rest of a series only when a change can affect those lessons.
  const target = editor?.original ?? (cancelling && cancelScope === "future" ? selected : undefined);
  const seriesEnd = target && (target.seriesId || editor?.mode === "makeup")
    ? toISO(addDays(parseISO(target.date), 731)) : "";
  const fetchFrom = startDate && startDate < toISO(periodStart) ? startDate : toISO(periodStart);
  const lastDay = [toISO(periodEnd), endDate, seriesEnd].sort().at(-1)!;
  const fetchTo = toISO(addDays(parseISO(lastDay), 1));
  const classRequest = useRef<{ reload: number; options: Promise<SchedulingClass[]> } | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true); setLoadError("");
      try {
        if (classRequest.current?.reload !== reload) {
          const options = fetchClasses().then(items => items.map(item => ({
            id: item.id, name: item.name, classType: item.classType, tuitionPolicy: item.tuitionPolicy,
            status: item.status, enrollmentCount: item.enrollmentCount, students: [],
          })));
          classRequest.current = { reload, options };
        }
        const options = classRequest.current.options;
        const [savedClasses, savedLessons] = await Promise.all([options, fetchCalendar(fetchFrom, fetchTo, options)]);
        if (!cancelled) {
          setClasses(savedClasses);
          setEntries(current => {
            const history = new Map(current.map(lesson => [lesson.id, lesson.history]));
            return savedLessons.map(lesson => ({ ...lesson, history: history.get(lesson.id) ?? lesson.history }));
          });
        }
      } catch (error) {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : "Unable to load the schedule.");
      } finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [fetchFrom, fetchTo, reload]);
  const classNames = new Map(classes.map(item => [item.id, item.name]));
  const calendarLessons = lessons.filter(lesson => !lesson.bookedSlot || lesson.status !== "cancelled").map((lesson) => ({
    ...lesson,
    student: classNames.get(lesson.classId) ?? "Lesson",
    subject: undefined,
    note: undefined,
    hasAbsences: lesson.absentStudents.length > 0,
  }));
  const affected = selected ? affectedLessons(lessons, selected, cancelScope) : [];
  const notify = (title: string) => setToasts([{ id: "schedule-update", tone: "success", title }]);
  function select(session: CalendarSession) {
    setSelectedId(session.id);
    setCancelling(false); setCancelScope("one"); setReason(""); setCancelError("");
  }
  const historyId = selected?.availability ? undefined : selected?.id;
  useEffect(() => {
    if (!historyId) return;
    void fetchLessonHistory(historyId).then(history => {
      setEntries(current => current.map(lesson => lesson.id === historyId ? { ...lesson, history: [...history, ...lesson.history.filter(entry => !history.includes(entry))] } : lesson));
    }).catch(() => setToasts([{ id: "history-error", tone: "danger", title: "Unable to load change history. Reopen the lesson to retry." }]));
  }, [historyId]);
  async function save(proposed: Lesson[], mode: Mode, draft: Draft, requestId: string) {
    await saveCalendarLesson(mode, draft, editor?.original, requestId);
    setEditor(undefined);
    setReload(value => value + 1);
    if (mode === "create" && proposed[0].classType === "FLEXIBLE_PRIVATE") {
      notify(proposed.length === 1 ? "1 slot added. It will appear here when booked." : proposed.length + " slots added. They will appear here when booked.");
    } else {
      changeCalendarDate(proposed[0].date);
      notify(`${proposed.length} lesson(s) ${mode === "reschedule" ? "rescheduled" : "scheduled"}.`);
    }
  }
  async function cancelLessons() {
    if (!selected || cancelPending.current) return;
    const key = JSON.stringify({ id: selected.id, cancelScope, reason });
    if (cancelRequest.current?.key !== key) cancelRequest.current = { key, id: crypto.randomUUID() };
    cancelPending.current = true; setSavingCancel(true); setCancelError("");
    try {
      await cancelCalendarLesson(selected.id, cancelScope, reason, cancelRequest.current.id);
      setSelectedId(undefined); setCancelling(false);
      setReload(value => value + 1);
      notify(`${affected.length} lesson(s) cancelled.`);
    } catch (error) { setCancelError(error instanceof Error ? error.message : "Unable to cancel the lesson."); }
    finally { cancelPending.current = false; setSavingCancel(false); }
  }
  return <>
    <PageHeader title="Calendar" description="Plan recurring lessons and manage changes to your teaching schedule."
      actions={<Button disabled={loading || Boolean(loadError)} icon="plus" onClick={() => setEditor({ mode: "create", date })}>Schedule lessons</Button>} />
    {loadError && <Banner tone="danger" title="Unable to load schedule">{loadError} <Button variant="ghost" size="sm" onClick={() => setReload(value => value + 1)}>Retry</Button></Banner>}
    <div className="pw-radios" aria-busy={loading}>
    <CalendarPanel period={period} sessions={calendarLessons} onSelect={select}
      onSlotClick={(slotDate, time) => { if (!loading && !loadError) setEditor({ mode: "create", date: slotDate, time }); }} />
    <LessonAgenda period={period} classes={classes} lessons={lessons} loading={loading} loadError={loadError}
      searchNames={lessonStudents} secondary={lesson => attendanceSummary(lesson) ?? "—"} onSelect={select} />
    </div>
    {selected && !editor && !cancelling && <LessonDetails key={selected.id} lesson={selected} classes={classes}
      original={lessons.find((lesson) => lesson.id === selected.originalId) ?? (selected.originalDate ? { ...selected, date: selected.originalDate } : undefined)}
      onClose={() => setSelectedId(undefined)}
      onReschedule={() => { setEditor({ mode: "reschedule", original: selected, date: selected.date }); setSelectedId(undefined); }}
      onCancel={() => setCancelling(true)}
      onMakeup={() => { setEditor({ mode: "makeup", original: selected, date: selected.date }); setSelectedId(undefined); }}
      />}
    {selected && !editor && cancelling && <Dialog open size="md" title="Cancel lessons"
      description={`${selected.student} · ${formatDMY(parseISO(selected.date))} · ${selected.start}–${selected.end}`}
      onClose={() => { if (!cancelPending.current) { setSelectedId(undefined); setCancelling(false); } }}
      footer={<>
        <Button variant="secondary" disabled={savingCancel} onClick={() => setCancelling(false)}>Keep lessons</Button>
        <Button variant="danger-solid" loading={savingCancel} disabled={savingCancel || loading || !!loadError} onClick={cancelLessons}>Confirm cancellation</Button>
      </>}>
      {cancelError && <Banner tone="danger" title="Unable to cancel lesson">{cancelError}</Banner>}
      {selected.seriesId && <RadioGroup legend="Cancel" value={cancelScope} onChange={setCancelScope} options={[
        { value: "one", label: "This lesson only" }, { value: "future", label: "This and following lessons" },
      ]} />}
      <TextField label="Cancellation reason (optional)" multiline value={reason} onChange={(event) => setReason(event.target.value)} />
      <Card tone="sunken" padding="sm" className="pw-radios" role="status">
        <p><strong>{affected.length} {affected.length === 1 ? "lesson will" : "lessons will"} be cancelled</strong></p>
        {selected.bookedSlot && <p>Cancelling this booking makes the time available again. The original booking stays in your history.</p>}
        <p>Lessons stay in the calendar history. Cancelled lessons create no new tuition charge or prepaid session deduction.</p>
      </Card>
      <Table caption="Lessons to cancel" rowKey="id" rows={affected} columns={[
        { key: "date", header: "Date", render: (lesson) => formatDMY(parseISO(lesson.date)) },
        { key: "time", header: "Time", render: (lesson) => `${lesson.start}–${lesson.end}` },
      ]} />
    </Dialog>}
    {editor && <ScheduleEditor {...editor} busy={loading || !!loadError} onPreview={previewCalendarSchedule} classes={classes} lessons={entries} onClose={() => setEditor(undefined)} onSave={save} />}
    <ToastRegion toasts={toasts} onDismiss={(id) => setToasts((current) => current.filter((toast) => toast.id !== id))} />
  </>;
}
