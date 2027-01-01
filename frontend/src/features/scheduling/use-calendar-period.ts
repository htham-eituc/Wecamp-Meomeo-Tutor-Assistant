import { useState } from "react";
import { addDays, mondayOf, monthLabel, parseISO, toISO } from "../../lib/date";

export function useCalendarPeriod(initialDate: string | (() => string), initialView: string | (() => string) = "week",
  remember?: (key: "calendarDate" | "calendarView", value: string) => void) {
  const [date, setDate] = useState(initialDate);
  const [view, setView] = useState(initialView);
  const [classId, setClassId] = useState("all");
  const [agendaDates, setAgendaDates] = useState<{ start: string; end: string } | null>(null);
  const [agendaPage, setAgendaPage] = useState(1);
  const anchor = parseISO(date);
  const week = mondayOf(anchor);
  const periodStart = view === "year" ? new Date(anchor.getFullYear(), 0, 1)
    : view === "month" ? new Date(anchor.getFullYear(), anchor.getMonth(), 1) : week;
  const periodEnd = view === "year" ? new Date(anchor.getFullYear(), 11, 31)
    : view === "month" ? new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0) : addDays(week, 6);
  const startDate = agendaDates?.start ?? toISO(periodStart);
  const endDate = agendaDates?.end ?? toISO(periodEnd);
  const periodLabel = view === "year" ? String(anchor.getFullYear()) : view === "month" ? monthLabel(anchor, "en")
    : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).formatRange(week, periodEnd);
  function changeCalendarDate(nextDate: string) {
    setDate(nextDate);
    remember?.("calendarDate", nextDate);
    if (!agendaDates) setAgendaPage(1);
  }
  function changeCalendarView(nextView: string) {
    setView(nextView);
    remember?.("calendarView", nextView);
    if (!agendaDates) setAgendaPage(1);
  }
  function navigate(direction: number) {
    const next = view === "year" ? new Date(anchor.getFullYear() + direction, 0, 1)
      : view === "month" ? new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1) : addDays(anchor, direction * 7);
    changeCalendarDate(toISO(next));
  }

  return { date, view, classId, setClassId, anchor, periodLabel, periodStart, periodEnd, startDate, endDate,
    changeCalendarDate, changeCalendarView, navigate, agendaDates, setAgendaDates, agendaPage, setAgendaPage };
}

export type CalendarPeriod = ReturnType<typeof useCalendarPeriod>;
