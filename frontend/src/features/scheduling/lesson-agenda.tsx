import { useState } from "react";
import { fuzzySearch } from "@wecamp/search";
import { EmptyState } from "../../components/common/empty-state";
import { Button, Card, DatePicker, Pagination, Select, StatusBadge, Table, TextField, type CalendarSession } from "../../components/ui";
import { formatDMY, parseISO } from "../../lib/date";
import type { CalendarPeriod } from "./use-calendar-period";

const AGENDA_PAGE_SIZE = 5;
type Props<T> = {
  period: CalendarPeriod;
  lessons: T[];
  classes: { id: string; name: string }[];
  student?: boolean;
  loading?: boolean;
  loadError?: string;
  searchNames: (lesson: T) => string[];
  secondary: (lesson: T) => string;
  onSelect: (lesson: T) => void;
};

export function LessonAgenda<T extends CalendarSession & { classId: string }>({
  period, lessons, classes, student, loading, loadError, searchNames, secondary, onSelect: select,
}: Props<T>) {
  const { startDate, endDate, agendaDates, setAgendaDates, agendaPage, setAgendaPage } = period;
  const { classId, setClassId } = period;
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const classNames = new Map(classes.map(item => [item.id, item.name]));
  const query = search.trim().toLocaleLowerCase();
  const agenda = fuzzySearch(lessons.filter((lesson) => {
    return (classId === "all" || lesson.classId === classId) &&
      (status === "all" || lesson.status === status) &&
      (!startDate || lesson.date >= startDate) && (!endDate || lesson.date <= endDate);
  }), query, lesson => [lesson.student, lesson.subject, classNames.get(lesson.classId),
    ...searchNames(lesson)]).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  const agendaPageCount = Math.max(1, Math.ceil(agenda.length / AGENDA_PAGE_SIZE));
  const currentAgendaPage = Math.min(agendaPage, agendaPageCount);
  const agendaOffset = (currentAgendaPage - 1) * AGENDA_PAGE_SIZE;
  const shownAgenda = agenda.slice(agendaOffset, agendaOffset + AGENDA_PAGE_SIZE);
  const hasAgendaFilters = Boolean(query || classId !== "all" || status !== "all" || agendaDates);
  return (
    <Card as="section" aria-label="Lesson agenda" padding="md"><div className="pw-radios">
      <div className="pw-table__session">
        <TextField label="Search lessons" type="search" icon="search" placeholder={student ? "Class or tutor name" : "Class or student name"}
          value={search} onChange={(event) => { setSearch(event.target.value); setAgendaPage(1); }} />
        <Select label="Filter by class" value={classId} onChange={(event) => { setClassId(event.target.value); setAgendaPage(1); }} options={[
          { value: "all", label: "All classes" }, ...classes.map((item) => ({ value: item.id, label: item.name })),
        ]} />
        <Select label="Filter by status" value={status} onChange={(event) => { setStatus(event.target.value); setAgendaPage(1); }} options={[
          { value: "all", label: "All statuses" }, { value: "scheduled", label: "Scheduled" },
          { value: "completed", label: "Completed" }, { value: "makeup", label: "Make-up" }, { value: "cancelled", label: "Cancelled" },
          ...(student ? [
            { value: "present", label: "Present" }, { value: "absent", label: "Absent" }, { value: "no-show", label: "No-show" },
          ] : [{ value: "pending", label: "Pending" }]),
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
      <p className="page-header__desc" role="status">
        {loading ? "Loading lessons…" : `Showing ${shownAgenda.length ? agendaOffset + 1 : 0}–${agendaOffset + shownAgenda.length} of ${agenda.length} lessons`}
      </p>
      <Table caption="Lesson agenda" rowKey="id" rows={shownAgenda}
        empty={loading ? <div className="lesson-agenda-loading" aria-hidden="true">
          {[0, 1, 2].map(row => <div className="lesson-agenda-loading__row" key={row}>
            {[0, 1, 2, 3, 4, 5].map(cell => <span key={cell} />)}
          </div>)}
        </div> : loadError ? <p>Unable to load lessons.</p> : <EmptyState title={hasAgendaFilters ? "No matching lessons" : "No lessons yet"}
          body={hasAgendaFilters ? "Try another search or clear the filters." : student ? "No lessons scheduled for this period." : "Schedule a lesson to get started."} />}

        columns={[
          { key: "date", header: "Date", render: (lesson) => formatDMY(parseISO(lesson.date)) },
          { key: "time", header: "Time", render: (lesson) => `${lesson.start}–${lesson.end}` },
          { key: "student", header: student ? "Class" : "Class / student", strong: true },
          { key: "attendance", header: student ? "Tutor" : "Attendance", render: secondary },
          { key: "status", header: "Status", render: (lesson) => <StatusBadge status={lesson.status ?? "scheduled"} /> },
        ]}
        rowActions={(lesson) => <Button variant="ghost" size="sm" aria-label={`${student ? "View" : "Manage"} ${lesson.student} on ${lesson.date}${student ? " at " + lesson.start : ""}`} onClick={() => select(lesson)}>{student ? "View lesson" : "Manage lesson"}</Button>} />
      <div className="pw-table__empty">
        <Pagination aria-label="Lesson pages" page={currentAgendaPage} pageCount={agendaPageCount} onChange={setAgendaPage} />
      </div>
    </div></Card>
  );
}
