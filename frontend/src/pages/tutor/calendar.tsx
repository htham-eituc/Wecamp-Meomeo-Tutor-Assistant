import { fuzzySearch } from "@wecamp/search";
import { useEffect, useRef, useState } from "react";
import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import {
  Banner, Button, Card, DatePicker, Dialog, MiniMonth, MonthGrid, Pagination, RadioGroup,
  SegmentedControl, Select, StatusBadge, Table, TextField, ToastRegion, WeekGrid,
  type CalendarSession, type ToastItem,
} from "../../components/ui";
import { addDays, formatDMY, mondayOf, monthLabel, parseISO, toISO } from "../../lib/date";
import { LessonDetails } from "../../features/scheduling/lesson-details";
import { ScheduleEditor } from "../../features/scheduling/schedule-editor";
import { attendanceSummary, affectedLessons, lessonStudents, type Draft, type Lesson, type Mode, type SchedulingClass } from "../../features/scheduling/schedule-model";

import { fetchClasses } from "../../services/class-service";
import { cancelCalendarLesson, fetchCalendar, fetchLessonHistory, previewCalendarSchedule, saveCalendarLesson } from "../../services/scheduling-service";

const AGENDA_PAGE_SIZE = 5;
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
  const [lessons, setLessons] = useState<Lesson[]>([]);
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
  const [date, setDate] = useState(restoredCalendarDate);
  const [view, setView] = useState(restoredCalendarView);
  const [classId, setClassId] = useState("all");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [agendaDates, setAgendaDates] = useState<{ start: string; end: string } | null>(null);
  const [agendaPage, setAgendaPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | undefined>(initialLessonId);
  const [editor, setEditor] = useState<Editor>();
  const [cancelling, setCancelling] = useState(false);
  const [cancelScope, setCancelScope] = useState("one");
  const [reason, setReason] = useState("");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const selected = lessons.find((lesson) => lesson.id === selectedId);
  const anchor = parseISO(date);
  const week = mondayOf(anchor);
  const periodStart = view === "year" ? new Date(anchor.getFullYear(), 0, 1)
    : view === "month" ? new Date(anchor.getFullYear(), anchor.getMonth(), 1) : week;
  const periodEnd = view === "year" ? new Date(anchor.getFullYear(), 11, 31)
    : view === "month" ? new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0) : addDays(week, 6);
  const startDate = agendaDates?.start ?? toISO(periodStart);
  const endDate = agendaDates?.end ?? toISO(periodEnd);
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
          setLessons(current => {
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
  const periodLabel = view === "year" ? String(anchor.getFullYear()) : view === "month" ? monthLabel(anchor, "en")
    : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).formatRange(week, periodEnd);
  const classNames = new Map(classes.map(item => [item.id, item.name]));
  const calendarLessons = lessons.map((lesson) => ({
    ...lesson,
    student: classNames.get(lesson.classId) ?? "Lesson",
    subject: undefined,
    note: undefined,
    hasAbsences: lesson.absentStudents.length > 0,
  }));
  const visible = calendarLessons.filter((lesson) => lesson.date >= toISO(periodStart) && lesson.date <= toISO(periodEnd))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  const query = search.trim().toLocaleLowerCase();
  const agenda = fuzzySearch(lessons.filter((lesson) => {
    return (classId === "all" || lesson.classId === classId) &&
      (status === "all" || lesson.status === status) &&
      (!startDate || lesson.date >= startDate) && (!endDate || lesson.date <= endDate);
  }), query, lesson => [lesson.student, lesson.subject, classNames.get(lesson.classId),
    ...lessonStudents(lesson)]).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  const agendaPageCount = Math.max(1, Math.ceil(agenda.length / AGENDA_PAGE_SIZE));
  const currentAgendaPage = Math.min(agendaPage, agendaPageCount);
  const agendaOffset = (currentAgendaPage - 1) * AGENDA_PAGE_SIZE;
  const shownAgenda = agenda.slice(agendaOffset, agendaOffset + AGENDA_PAGE_SIZE);
  const hasAgendaFilters = Boolean(query || classId !== "all" || status !== "all" || agendaDates);
  const affected = selected ? affectedLessons(lessons, selected, cancelScope) : [];
  const notify = (title: string) => setToasts([{ id: "schedule-update", tone: "success", title }]);
  function changeCalendarDate(nextDate: string) {
    setDate(nextDate);
    rememberCalendar("calendarDate", nextDate);
    if (!agendaDates) setAgendaPage(1);
  }
  function changeCalendarView(nextView: string) {
    setView(nextView);
    rememberCalendar("calendarView", nextView);
    if (!agendaDates) setAgendaPage(1);
  }
  function navigate(direction: number) {
    const next = view === "year" ? new Date(anchor.getFullYear() + direction, 0, 1)
      : view === "month" ? new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1) : addDays(anchor, direction * 7);
    changeCalendarDate(toISO(next));
  }
  function select(session: CalendarSession) {
    setSelectedId(session.id);
    setCancelling(false); setCancelScope("one"); setReason(""); setCancelError("");
  }
  const historyId = selected?.availability ? undefined : selected?.id;
  useEffect(() => {
    if (!historyId) return;
    void fetchLessonHistory(historyId).then(history => {
      setLessons(current => current.map(lesson => lesson.id === historyId ? { ...lesson, history: [...history, ...lesson.history.filter(entry => !history.includes(entry))] } : lesson));
    }).catch(() => setToasts([{ id: "history-error", tone: "danger", title: "Unable to load change history. Reopen the lesson to retry." }]));
  }, [historyId]);
  async function save(proposed: Lesson[], mode: Mode, draft: Draft, requestId: string) {
    await saveCalendarLesson(mode, draft, editor?.original, requestId);
    setEditor(undefined);
    changeCalendarDate(proposed[0].date);
    setReload(value => value + 1);
    notify(`${proposed.length} lesson(s) ${mode === "reschedule" ? "rescheduled" : "scheduled"}.`);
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
      <div className="pw-table__session">
        <SegmentedControl aria-label="Calendar mode" value={view} onChange={changeCalendarView} options={[
          { value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "year", label: "Year" },
        ]} />
      </div>
    <Card as="section" aria-label="Teaching calendar" padding="md"><div className="pw-radios">
      <div className="pw-table__session">
        <nav className="page-header__actions" aria-label="Calendar navigation">
          <Button variant="secondary" onClick={() => changeCalendarDate(toISO(new Date()))}>To today</Button>
          <Button variant="ghost" iconOnly icon="chevron-left" aria-label="Previous period" onClick={() => navigate(-1)} />
          <Button variant="ghost" iconOnly icon="chevron-right" aria-label="Next period" onClick={() => navigate(1)} />
        </nav>
        <h2 className="heading" aria-live="polite">{periodLabel}</h2>
      </div>
      {view === "week" && <WeekGrid weekStart={date} sessions={calendarLessons.filter((lesson) => lesson.status !== "cancelled")}
        startHour={Math.min(7, ...visible.map((lesson) => Number(lesson.start.slice(0, 2))))} endHour={Math.max(21, ...visible.map((lesson) => Math.ceil(Number(lesson.end?.slice(0, 2) ?? 0) + Number(lesson.end?.slice(3) ?? 0) / 60)))} onSelect={select}
        onSlotClick={(slotDate, time) => { if (!loading && !loadError) setEditor({ mode: "create", date: slotDate, time }); }} />}
      {view === "month" && <MonthGrid year={anchor.getFullYear()} month={anchor.getMonth()} sessions={visible}
        selectedDate={date} onSelectDay={(day) => { changeCalendarDate(day); changeCalendarView("week"); }} />}
      {view === "year" && <div className="pw-tablewrap__scroll" role="group" aria-label="Year schedule">
        <table className="pw-table" role="presentation"><tbody>
          {Array.from({ length: 3 }, (_, row) => <tr key={row}>
            {Array.from({ length: 4 }, (_, column) => {
              const month = row * 4 + column;
              return <td key={month}><MiniMonth fluid
                view={new Date(anchor.getFullYear(), month, 1)} monthOnly value={date}
                onPick={(day) => { changeCalendarDate(day); changeCalendarView("month"); }} /></td>;
            })}
          </tr>)}
        </tbody></table>
      </div>}
    </div></Card>
    <Card as="section" aria-label="Lesson agenda" padding="md"><div className="pw-radios">
      <div className="pw-table__session">
        <TextField label="Search lessons" type="search" icon="search" placeholder="Class or student name"
          value={search} onChange={(event) => { setSearch(event.target.value); setAgendaPage(1); }} />
        <Select label="Filter by class" value={classId} onChange={(event) => { setClassId(event.target.value); setAgendaPage(1); }} options={[
          { value: "all", label: "All classes" }, ...classes.map((item) => ({ value: item.id, label: item.name })),
        ]} />
        <Select label="Filter by status" value={status} onChange={(event) => { setStatus(event.target.value); setAgendaPage(1); }} options={[
          { value: "all", label: "All statuses" }, { value: "scheduled", label: "Scheduled" },
          { value: "completed", label: "Completed" }, { value: "makeup", label: "Make-up" }, { value: "cancelled", label: "Cancelled" },
          { value: "pending", label: "Pending" },
        ]} />
        <DatePicker label="Start date" value={startDate} max={endDate || undefined} onChange={(value) => { setAgendaDates({ start: value, end: endDate }); setAgendaPage(1); }} />
        <DatePicker label="End date" value={endDate} min={startDate || undefined} onChange={(value) => { setAgendaDates({ start: startDate, end: value }); setAgendaPage(1); }} />
        {hasAgendaFilters && <div className="pw-field">
          <span className="pw-label" aria-hidden="true">&nbsp;</span>
          <Button variant="secondary" size="md" onClick={() => {
            setSearch(""); setClassId("all"); setStatus("all"); setAgendaDates(null); setAgendaPage(1);
          }}>Clear filters</Button>
        </div>}
      </div>
      <div className="pw-table__session">
        {agendaDates && <p className="page-header__desc">Custom date range</p>}
        {agendaDates && <Button variant="ghost" size="sm" onClick={() => { setAgendaDates(null); setAgendaPage(1); }}>Use calendar dates</Button>}
      </div>
      <p className="page-header__desc" role="status">Showing {shownAgenda.length ? agendaOffset + 1 : 0}–{agendaOffset + shownAgenda.length} of {agenda.length} lessons</p>
      <Table caption="Lesson agenda" rowKey="id" rows={shownAgenda}
        empty={loading ? <p>Loading lessons...</p> : loadError ? <p>Unable to load lessons.</p> : <EmptyState title={hasAgendaFilters ? "No matching lessons" : "No lessons yet"}
          body={hasAgendaFilters ? "Try another search or clear the filters." : "Schedule a lesson to get started."} />}

        columns={[
          { key: "date", header: "Date", render: (lesson) => formatDMY(parseISO(lesson.date)) },
          { key: "time", header: "Time", render: (lesson) => `${lesson.start}–${lesson.end}` },
          { key: "student", header: "Class / student", strong: true },
          { key: "attendance", header: "Attendance", render: (lesson) => attendanceSummary(lesson) ?? "—" },
          { key: "status", header: "Status", render: (lesson) => <StatusBadge status={lesson.status ?? "scheduled"} /> },
        ]}
        rowActions={(lesson) => <Button variant="ghost" size="sm" aria-label={`Manage ${lesson.student} on ${lesson.date}`} onClick={() => select(lesson)}>Manage lesson</Button>} />
      <div className="pw-table__empty">
        <Pagination aria-label="Lesson pages" page={currentAgendaPage} pageCount={agendaPageCount} onChange={setAgendaPage} />
      </div>
    </div></Card>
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
    {editor && <ScheduleEditor {...editor} busy={loading || !!loadError} onPreview={previewCalendarSchedule} classes={classes} lessons={lessons} onClose={() => setEditor(undefined)} onSave={save} />}
    <ToastRegion toasts={toasts} onDismiss={(id) => setToasts((current) => current.filter((toast) => toast.id !== id))} />
  </>;
}
