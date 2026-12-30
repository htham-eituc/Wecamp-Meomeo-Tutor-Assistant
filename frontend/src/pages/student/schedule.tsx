import { isSavedLesson } from "../../services/lesson-note-service";
import { TutorFeedback } from "../../features/lesson-notes/tutor-feedback";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { PageHeader } from "../../components/common/page-header";
import {
  Avatar,
  Banner,
  Button,
  Card,
  Dialog,
  MonthGrid,
  SegmentedControl,
  Select,
  SessionBlock,
  SlotPicker,
  StatusBadge,
  ToastRegion,
  WeekGrid,
  type ToastItem,
} from "../../components/ui";
import {
  ATTENDANCE_LABELS,
  BOOKING_AVAILABLE,
  bookPrivateSlot,
  listBookableSlots,
  listStudentSessions,
  type BookableSlotDay,
  type StudentLessonItem,
} from "../../features/student-portal/student-portal-service";
import { addDays, formatDMY, mondayOf, monthLabel, parseISO, toISO, toMinutes } from "../../lib/date";

type CalendarView = "week" | "month";

export function StudentSchedulePage() {
  const todayIso = toISO(new Date());
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<StudentLessonItem[]>([]);
  const [slotDays, setSlotDays] = useState<BookableSlotDay[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [view, setView] = useState<CalendarView>("week");
  const [anchorDate, setAnchorDate] = useState<string>(todayIso);
  const [selectedDay, setSelectedDay] = useState<string>(todayIso);
  const [classFilter, setClassFilter] = useState<string>("");
  const [selectedSession, setSelectedSession] = useState<StudentLessonItem | null>(null);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [selectedSlotId, setSelectedSlotId] = useState<string>("");
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingError, setBookingError] = useState("");
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([listStudentSessions(), BOOKING_AVAILABLE ? listBookableSlots() : Promise.resolve([])])
      .then(([sessionList, availableSlots]) => {
        if (cancelled) return;
        setSessions(sessionList);
        setSlotDays(availableSlots);
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const classOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const s of sessions) seen.set(s.classId, s.className);
    return [
      { value: "", label: "All classes" },
      ...Array.from(seen.entries()).map(([value, label]) => ({ value, label })),
    ];
  }, [sessions]);

  const filteredSessions = useMemo(
    () => (classFilter ? sessions.filter((s) => s.classId === classFilter) : sessions),
    [sessions, classFilter],
  );

  const daySessions = useMemo(
    () =>
      filteredSessions
        .filter((s) => s.date === selectedDay)
        .sort((a, b) => (a.start < b.start ? -1 : 1)),
    [filteredSessions, selectedDay],
  );

  const anchor = parseISO(anchorDate);
  const weekStart = mondayOf(anchor);
  const weekEnd = addDays(weekStart, 6);
  // The grid covers 8:00-22:00 and grows to fit any earlier or later lesson this week.
  const weekSessions = filteredSessions.filter((s) => s.date >= toISO(weekStart) && s.date <= toISO(weekEnd));
  const startHour = Math.min(8, ...weekSessions.map((s) => Math.floor(toMinutes(s.start) / 60)));
  const endHour = Math.max(22, ...weekSessions.map((s) => Math.ceil(toMinutes(s.end ?? s.start) / 60)));
  const periodLabel =
    view === "week"
      ? `${formatDMY(weekStart)} – ${formatDMY(weekEnd)}`
      : monthLabel(anchor, "en");

  function shiftPeriod(direction: -1 | 1) {
    if (view === "week") {
      setAnchorDate(toISO(addDays(anchor, direction * 7)));
    } else {
      setAnchorDate(toISO(new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1)));
    }
  }

  async function handleConfirmBooking() {
    if (!selectedSlotId || bookingBusy) return;
    setBookingBusy(true);
    setBookingError("");
    try {
      const created = await bookPrivateSlot(selectedSlotId);
      const refreshedSlots = await listBookableSlots();
      setSessions((current) => [...current, created]);
      setSlotDays(refreshedSlots);
      setAnchorDate(created.date);
      setSelectedDay(created.date);
      setSelectedSlotId("");
      setBookingOpen(false);
      setToasts((current) => [
        ...current,
        {
          id: Date.now(),
          tone: "success",
          title: "Slot requested",
          body: `${created.className} on ${formatDMY(parseISO(created.date))} at ${created.start}.`,
        },
      ]);
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : "Could not book that slot.");
    } finally {
      setBookingBusy(false);
    }
  }

  const hasAvailableSlot = slotDays.some((day) => day.slots.some((slot) => !slot.disabled));

  return (
    <>
      <PageHeader
        title="Schedule"
        description="Lessons in all your classes, including cancelled and make-up lessons."
        actions={
          BOOKING_AVAILABLE && <Button
            icon="plus"
            disabled={!hasAvailableSlot}
            onClick={() => {
              setBookingError("");
              setSelectedSlotId("");
              setBookingOpen(true);
            }}
          >
            Book slot
          </Button>
        }
      />

      {status === "loading" && (
        <Card padding="lg">
          <p>Loading schedule…</p>
        </Card>
      )}

      {status === "error" && (
        <Banner tone="danger" title="Could not load schedule">
          Refresh the page to try again.
        </Banner>
      )}

      {status === "ready" && (
        <div className="student-section">
          <div className="student-schedule-bar">
            <div className="student-schedule-bar__nav">
              <Button
                variant="secondary"
                size="sm"
                iconOnly
                icon="chevron-left"
                aria-label={view === "week" ? "Previous week" : "Previous month"}
                onClick={() => shiftPeriod(-1)}
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setAnchorDate(todayIso);
                  setSelectedDay(todayIso);
                }}
              >
                Today
              </Button>
              <Button
                variant="secondary"
                size="sm"
                iconOnly
                icon="chevron-right"
                aria-label={view === "week" ? "Next week" : "Next month"}
                onClick={() => shiftPeriod(1)}
              />
              <span className="student-schedule-bar__label pw-num">{periodLabel}</span>
            </div>

            <div className="student-schedule-bar__controls">
              <Select
                label=""
                aria-label="Filter by class"
                value={classFilter}
                onChange={(event) => setClassFilter(event.target.value)}
                options={classOptions}
                className="student-schedule-bar__filter"
              />
              <SegmentedControl
                aria-label="Schedule view"
                value={view}
                onChange={(next) => setView(next as CalendarView)}
                options={[
                  { value: "week", label: "Week" },
                  { value: "month", label: "Month" },
                ]}
              />
            </div>
          </div>

          {filteredSessions.length === 0 && (
            <Banner title="No sessions scheduled">
              Lessons your tutor schedules for your classes will appear here.
            </Banner>
          )}

          {view === "week" ? (
            <WeekGrid
              weekStart={anchorDate}
              today={todayIso}
              startHour={startHour}
              endHour={endHour}
              sessions={filteredSessions}
              selectedId={selectedSession?.id}
              onSelect={(session) => {
                const full = filteredSessions.find((s) => s.id === session.id) ?? null;
                setSelectedSession(full);
              }}
            />
          ) : (
            <div className="student-month-layout">
              <MonthGrid
                year={anchor.getFullYear()}
                month={anchor.getMonth()}
                today={todayIso}
                selectedDate={selectedDay}
                sessions={filteredSessions}
                onSelectDay={setSelectedDay}
              />
              <Card padding="md" className="student-day-panel">
                <h2 className="subheading">Sessions on {formatDMY(parseISO(selectedDay))}</h2>
                {daySessions.length === 0 ? (
                  <p className="body-sm" style={{ color: "var(--ink-muted)" }}>
                    No lessons scheduled for this day.
                  </p>
                ) : (
                  <div className="student-day-panel__list">
                    {daySessions.map((session) => (
                      <SessionBlock
                        key={session.id}
                        student={session.className}
                        subject={session.tutorName}
                        time={session.end ? `${session.start} – ${session.end}` : session.start}
                        status={session.status}
                        selected={selectedSession?.id === session.id}
                        onClick={() => setSelectedSession(session)}
                      />
                    ))}
                  </div>
                )}
              </Card>
            </div>
          )}
        </div>
      )}

      {selectedSession && (
        <Dialog
          open
          size="sm"
          className="student-feedback-dialog"
          title={selectedSession.className}
          description={`${formatDMY(parseISO(selectedSession.date))} · ${selectedSession.start}${selectedSession.end ? ` – ${selectedSession.end}` : ""}`}
          onClose={() => setSelectedSession(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setSelectedSession(null)}>
                Close
              </Button>
              <Button icon="arrow-up-right" onClick={() => navigate(`/student/classes/${selectedSession.classId}`)}>
                Open class
              </Button>
            </>
          }
        >
          <div className="student-detail">
            <div>
              <StatusBadge status={selectedSession.status ?? "scheduled"} />
            </div>
            <dl className="student-detail__list">
              <dt>Tutor</dt>
              <dd className="student-detail__tutor">
                <Avatar avatarPath={selectedSession.tutorAvatarPath} name={selectedSession.tutorName} size="sm" />
                <span>{selectedSession.tutorName}</span>
              </dd>
              {selectedSession.topic && (
                <>
                  <dt>Topic</dt>
                  <dd>{selectedSession.topic}</dd>
                </>
              )}
              {selectedSession.makeUpFor && (
                <>
                  <dt>Make-up for</dt>
                  <dd className="pw-num">{formatDMY(parseISO(selectedSession.makeUpFor))}</dd>
                </>
              )}
              {selectedSession.cancellationReason && (
                <>
                  <dt>Cancelled</dt>
                  <dd>{selectedSession.cancellationReason}</dd>
                </>
              )}
              {selectedSession.attendance && selectedSession.lessonStatus !== "CANCELLED" && (
                <>
                  <dt>Attendance</dt>
                  <dd>{ATTENDANCE_LABELS[selectedSession.attendance]}</dd>
                </>
              )}
              {!isSavedLesson(selectedSession.id) && selectedSession.tutorNote && (
                <>
                  <dt>Tutor note</dt>
                  <dd>{selectedSession.tutorNote}</dd>
                </>
              )}
            </dl>
            <TutorFeedback lessonId={selectedSession.id} />
          </div>
        </Dialog>
      )}

      <Dialog
        open={bookingOpen}
        size="md"
        title="Book a 1-on-1 slot"
        description="Choose an available time for Advanced CS 1-on-1. Each private slot has capacity 1."
        onClose={() => setBookingOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setBookingOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={bookingBusy}
              disabled={!selectedSlotId}
              onClick={handleConfirmBooking}
            >
              Request slot
            </Button>
          </>
        }
      >
        <div className="student-detail">
          {bookingError && (
            <Banner tone="danger" title="Could not book slot">
              {bookingError}
            </Banner>
          )}
          <SlotPicker
            legend="Available slots"
            value={selectedSlotId}
            onChange={setSelectedSlotId}
            days={slotDays.map((day) => ({
              label: day.label,
              slots: day.slots.map((slot) => ({
                id: slot.id,
                time: `${slot.time} – ${slot.end}`,
                disabled: slot.disabled,
              })),
            }))}
          />
        </div>
      </Dialog>

      <ToastRegion
        toasts={toasts}
        onDismiss={(id) => setToasts((current) => current.filter((t) => t.id !== id))}
      />
    </>
  );
}
