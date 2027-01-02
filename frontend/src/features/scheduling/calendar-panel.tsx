import { Button, Card, MiniMonth, MonthGrid, SegmentedControl, WeekGrid, type CalendarSession } from "../../components/ui";
import { toISO, toMinutes } from "../../lib/date";
import type { CalendarPeriod } from "./use-calendar-period";

type Props = {
  period: CalendarPeriod;
  sessions: CalendarSession[];
  loading?: boolean;
  student?: boolean;
  selectedId?: string;
  onSelect: (session: CalendarSession) => void;
  onSlotClick?: (date: string, time: string) => void;
};

export function CalendarPanel({ period, sessions: calendarLessons, loading = false, student, selectedId, onSelect: select, onSlotClick }: Props) {
  const { date, view, anchor, periodStart, periodEnd, periodLabel, navigate, changeCalendarDate, changeCalendarView } = period;
  const from = toISO(periodStart);
  const to = toISO(periodEnd);
  const visible = calendarLessons.filter(lesson => lesson.date >= from && lesson.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  return (
    <>
      <div className="pw-table__session">
        <SegmentedControl aria-label="Calendar mode" value={view} onChange={changeCalendarView} options={[
          { value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "year", label: "Year" },
        ]} />
      </div>
      <Card as="section" aria-label={student ? "My calendar" : "Teaching calendar"} padding="md"><div className="pw-radios">
        <div className="pw-table__session">
          <nav className="page-header__actions" aria-label="Calendar navigation">
            <Button variant="secondary" onClick={() => changeCalendarDate(toISO(new Date()))}>To today</Button>
            <Button variant="ghost" iconOnly icon="chevron-left" aria-label="Previous period" onClick={() => navigate(-1)} />
            <Button variant="ghost" iconOnly icon="chevron-right" aria-label="Next period" onClick={() => navigate(1)} />
          </nav>
          <h2 className="heading" aria-live="polite">{periodLabel}</h2>
        </div>
        {view === "week" && <WeekGrid weekStart={date} selectedId={selectedId} loading={loading} sessions={visible.filter((lesson) => lesson.status !== "cancelled")}
          startHour={Math.min(student ? 8 : 7, ...visible.map(lesson => Math.floor(toMinutes(lesson.start) / 60)))}
          endHour={Math.max(student ? 22 : 21, ...visible.map(lesson => Math.ceil(toMinutes(lesson.end ?? lesson.start) / 60)))}
          onSelect={select}
          onSlotClick={onSlotClick} />}
        {view === "month" && <MonthGrid year={anchor.getFullYear()} month={anchor.getMonth()} loading={loading} sessions={visible}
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
    </>
  );
}
