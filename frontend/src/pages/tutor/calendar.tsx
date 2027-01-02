import { fetchClasses } from "../../services/class-service";
import { useServerQuery, useServerAction, useInvalidate, useServerRead } from "../../hooks/use-server-query";
import { useClasses } from "../../features/classes/class-list";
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
  const classesQuery = useClasses();
  const read = useServerRead();
  const loadSchedule = (from: string, to: string) => fetchCalendar(from, to,
    read(["classes", "list"], signal => fetchClasses(undefined, signal), 300_000).then(items => items.map(item => ({
      id: item.id, name: item.name, classType: item.classType, tuitionPolicy: item.tuitionPolicy,
      status: item.status, enrollmentCount: item.enrollmentCount, students: [],
    }))));
  const classes: SchedulingClass[] = (classesQuery.data ?? []).map(item => ({
    id: item.id, name: item.name, classType: item.classType, tuitionPolicy: item.tuitionPolicy,
    status: item.status, enrollmentCount: item.enrollmentCount, students: [],
  }));
  const invalidate = useInvalidate();
  const mutate = useServerAction([["calendar"], ["lesson-history"], ["attendance"], ["dashboard"], ["billing"], ["upcoming-lessons"], ["search"]]);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("meodesk-class-updates");
    channel.onmessage = () => { void invalidate(["classes"], ["calendar"]); };
    return () => channel.close();
  }, [invalidate]);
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

  const baseFrom = startDate && startDate < toISO(periodStart) ? startDate : toISO(periodStart);
  const baseTo = toISO(addDays(parseISO([toISO(periodEnd), endDate].sort().at(-1)!), 1));
  const baseQuery = useServerQuery(["calendar", baseFrom, baseTo], () => loadSchedule(baseFrom, baseTo), { staleTime: 30_000 });
  const selectedBase = baseQuery.data?.find(lesson => lesson.id === selectedId);
  // Fetch the rest of a series only when a change can affect those lessons.
  const target = editor?.original ?? (cancelling && cancelScope === "future" ? selectedBase : undefined);
  const seriesEnd = target && (target.seriesId || editor?.mode === "makeup")
    ? toISO(addDays(parseISO(target.date), 731)) : "";
  const fetchFrom = startDate && startDate < toISO(periodStart) ? startDate : toISO(periodStart);
  const lastDay = [toISO(periodEnd), endDate, seriesEnd].sort().at(-1)!;
  const fetchTo = toISO(addDays(parseISO(lastDay), 1));
  const expanded = fetchFrom !== baseFrom || fetchTo !== baseTo;
  const extendedQuery = useServerQuery(["calendar", fetchFrom, fetchTo], () => loadSchedule(fetchFrom, fetchTo), { enabled: expanded, staleTime: 30_000 });
  const scheduleQuery = expanded ? extendedQuery : baseQuery;
  const entries = scheduleQuery.data ?? [];
  const lessons = entries.filter(lesson => !lesson.availability);
  const selectedEntry = lessons.find(lesson => lesson.id === selectedId);
  const historyQuery = useServerQuery(["lesson-history", selectedId], () => fetchLessonHistory(selectedId!), { enabled: Boolean(selectedEntry && !selectedEntry.availability) });
  const selected = selectedEntry && { ...selectedEntry, history: [...(historyQuery.data ?? []), ...selectedEntry.history.filter(entry => !historyQuery.data?.includes(entry))] };
  const loading = classesQuery.isPending || scheduleQuery.isPending;
  const loadError = (classesQuery.error ?? scheduleQuery.error)?.message ?? "";
  const reload = () => { void invalidate(["classes"], ["calendar"]); };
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
  async function save(proposed: Lesson[], mode: Mode, draft: Draft, requestId: string) {
    await mutate(() => saveCalendarLesson(mode, draft, editor?.original, requestId));
    setEditor(undefined);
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
      await mutate(() => cancelCalendarLesson(selected.id, cancelScope, reason, cancelRequest.current!.id));
      setSelectedId(undefined); setCancelling(false);
        notify(`${affected.length} lesson(s) cancelled.`);
    } catch (error) { setCancelError(error instanceof Error ? error.message : "Unable to cancel the lesson."); }
    finally { cancelPending.current = false; setSavingCancel(false); }
  }
  return <>
    <PageHeader title="Calendar"
      actions={<Button disabled={loading || Boolean(loadError)} icon="plus" onClick={() => setEditor({ mode: "create", date })}>Schedule lessons</Button>} />
    {loadError && <Banner tone="danger" title="Unable to load schedule">{loadError} <Button variant="ghost" size="sm" onClick={() => reload()}>Retry</Button></Banner>}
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
    {editor && <ScheduleEditor {...editor} busy={loading || !!loadError} onPreview={async draft => { await read(["schedule-preview", draft], async () => { await previewCalendarSchedule(draft); return true; }); }} classes={classes} lessons={entries} onClose={() => setEditor(undefined)} onSave={save} />}
    <ToastRegion toasts={toasts} onDismiss={(id) => setToasts((current) => current.filter((toast) => toast.id !== id))} />
  </>;
}
