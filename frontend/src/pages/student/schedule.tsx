import { CalendarPanel } from "../../features/scheduling/calendar-panel";
import { LessonAgenda } from "../../features/scheduling/lesson-agenda";
import { useCalendarPeriod } from "../../features/scheduling/use-calendar-period";
import { BookingSummary, BookingTimes } from "../../features/student-portal/booking-times";
import { fetchAvailability, confirmBooking, cancelBooking, type BookingClass } from "../../features/student-portal/student-portal-api";
import { isSavedLesson } from "../../services/lesson-note-service";
import { TutorFeedback } from "../../features/lesson-notes/tutor-feedback";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { PageHeader } from "../../components/common/page-header";
import {
  Avatar,
  Banner,
  Button,
  Dialog,
  Select,
  StatusBadge,
  ToastRegion,
  type ToastItem,
} from "../../components/ui";
import {
  ATTENDANCE_LABELS,
  listStudentSessions,
  type StudentLessonItem,
} from "../../features/student-portal/student-portal-service";
import { formatDMY, parseISO, toISO } from "../../lib/date";

export function StudentSchedulePage() {
  const todayIso = toISO(new Date());
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<StudentLessonItem[]>([]);
  const [choices, setChoices] = useState<BookingClass[]>([]);
  const [bookingClass, setBookingClass] = useState("");
  const [availabilityFailed, setAvailabilityFailed] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const period = useCalendarPeriod(todayIso);
  const classFilter = period.classId === "all" ? "" : period.classId;
  const [selectedSession, setSelectedSession] = useState<StudentLessonItem | null>(null);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [selectedSlotId, setSelectedSlotId] = useState<string>("");
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingError, setBookingError] = useState("");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const dismissToast = useCallback((id: ToastItem["id"]) => {
    setToasts(current => current.filter(toast => toast.id !== id));
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchAvailability().then(items => {
      if (!cancelled) {
        setChoices(items);
        setAvailabilityFailed(false);
      }
    }).catch(() => {
      if (!cancelled) setAvailabilityFailed(true);
    });
    listStudentSessions()
      .then(sessionList => {
        if (cancelled) return;
        setSessions(sessionList);
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  const classOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const s of sessions) seen.set(s.classId, s.className);
    return Array.from(seen, ([id, name]) => ({ id, name }));
  }, [sessions]);

  const filteredSessions = useMemo(
    () => (classFilter ? sessions.filter((s) => s.classId === classFilter) : sessions),
    [sessions, classFilter],
  );

  const course = choices.find(c => c.classId === bookingClass) ?? choices[0];
  const slot = course?.slots.find(s => s.id === selectedSlotId);
  function closeDetails() {
    if (bookingBusy) return;
    setSelectedSession(null);
    setBookingError("");
    setConfirmCancel(false);
  }

  async function saveBooking() {
    if (bookingBusy || (!selectedSession && !slot)) return;
    setBookingBusy(true);
    setBookingError("");
    try {
      if (selectedSession) {
        await cancelBooking(selectedSession.id);
        closeDetails();
      } else if (slot) {
        const saved = await confirmBooking(course.classId, slot.id, slot.revision);
        const existing = sessions.find(s => s.id === saved.id);
        if (existing) openDetails(existing);
        period.changeCalendarDate(existing?.date ?? slot.date);
        period.changeCalendarView("week");
        period.setAgendaDates(null);
        period.setAgendaPage(1);
        period.setClassId(course.classId);
        setBookingOpen(false);
      }
      const title = selectedSession ? "Booking cancelled" : "Booking confirmed";
      setToasts([{ id: title, tone: "success", title }]);
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : "Could not save the booking.");
    } finally {
      setSelectedSlotId("");
      setRefresh(value => value + 1);
      setBookingBusy(false);
    }
  }

  const deadline = selectedSession?.cancelBy;
  const [clock, setClock] = useState(Date.now);
  const canCancel = deadline && clock <= Date.parse(deadline);
  useEffect(() => {
    if (!deadline || !canCancel) return;
    const remaining = Date.parse(deadline) - Date.now() + 1;
    const timer = window.setTimeout(() => setClock(Date.now), Math.min(remaining, 86400000));
    return () => window.clearTimeout(timer);
  }, [deadline, canCancel, clock]);

  function openDetails(session: StudentLessonItem | null) {
    setClock(Date.now);
    setSelectedSession(session);
  }

  return (
    <>
      <PageHeader
        title="Schedule"
        description="Lessons in all your classes, including cancelled and make-up lessons."
        actions={
          choices.length > 0 && <Button
            icon="plus"
            disabled={bookingBusy}
            onClick={() => {
              setBookingError("");
              setSelectedSlotId("");
              setBookingClass(classFilter);
              setRefresh(value => value + 1);
              setBookingOpen(true);
            }}
          >
            Book slot
          </Button>
        }
      />

      {availabilityFailed && (
        <Banner title="Could not load available times">
          <Button variant="secondary" onClick={() => setRefresh(value => value + 1)}>Retry</Button>
        </Banner>
      )}

      {status === "error" && (
        <Banner tone="danger" title="Could not load schedule">
          Refresh the page to try again.
        </Banner>
      )}

      <div className="pw-radios" aria-busy={status === "loading"}>
        {status === "loading" && <p className="page-header__desc" role="status">Loading schedule…</p>}
        {status === "ready" && sessions.length === 0 && (
          <Banner title="No sessions scheduled">
            Lessons your tutor schedules for your classes will appear here.
          </Banner>
        )}
        <CalendarPanel student period={period} sessions={filteredSessions} selectedId={selectedSession?.id}
          onSelect={session => openDetails(sessions.find(item => item.id === session.id) ?? null)} />
        <LessonAgenda student loading={status === "loading"} loadError={status === "error" ? "Unable to load schedule" : ""} period={period} lessons={sessions} classes={classOptions}
          searchNames={lesson => [lesson.tutorName, lesson.topic ?? ""]}
          secondary={lesson => lesson.tutorName} onSelect={openDetails} />
      </div>

      {selectedSession && (
        <Dialog
          open
          size="sm"
          className="student-feedback-dialog"
          title={selectedSession.className}
          description={`${formatDMY(parseISO(selectedSession.date))} · ${selectedSession.start}${selectedSession.end ? ` – ${selectedSession.end}` : ""}`}
          onClose={closeDetails}
          footer={
            <>
              <Button variant="secondary" onClick={closeDetails} disabled={bookingBusy}>
                Close
              </Button>
              {canCancel && (
                <Button variant="secondary" loading={bookingBusy}
                  onClick={() => confirmCancel ? saveBooking() : setConfirmCancel(true)}>
                  {confirmCancel ? "Confirm cancellation" : "Cancel booking"}
                </Button>
              )}
              {selectedSession.classType !== "FLEXIBLE_PRIVATE" && (
                <Button disabled={bookingBusy} icon="arrow-up-right" onClick={() => navigate(`/student/classes/${selectedSession.classId}`)}>
                  Open class
                </Button>
              )}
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
            {deadline && <p className="body-sm">
              {canCancel ? (confirmCancel ? "Cancel this lesson and release the slot at no charge?" :
                "Free cancellation until " + new Date(deadline).toLocaleString("en-GB", { timeZone: "Asia/Ho_Chi_Minh" }) + " (Vietnam time).")
                : "Cancellation closed. A no-show may be charged under your class policy."}
            </p>}
            {bookingError && <Banner tone="danger" title="Could not cancel booking">{bookingError}</Banner>}
            <TutorFeedback lessonId={selectedSession.id} />
          </div>
        </Dialog>
      )}

      <Dialog
        open={bookingOpen}
        size="md"
        title="Book a 1-on-1 slot"
        description="All times are shown in Vietnam time (UTC+7)."
        onClose={() => { if (!bookingBusy) { setBookingOpen(false); setBookingError(""); } }}
        footer={
          <>
            <Button variant="secondary" disabled={bookingBusy} onClick={() => { setBookingOpen(false); setBookingError(""); }}>
              Cancel
            </Button>
            <Button loading={bookingBusy} disabled={!slot || availabilityFailed} onClick={saveBooking}>
              Confirm booking
            </Button>
          </>
        }
      >
        <div className="student-detail">
          {bookingError && <Banner tone="danger" title="Could not book slot">{bookingError}</Banner>}
          <Select label="Class" value={course?.classId ?? ""} disabled={bookingBusy}
            options={choices.map(c => ({ value: c.classId, label: c.className + " · " + c.tutorName }))}
            onChange={event => { setBookingClass(event.target.value); setSelectedSlotId(""); setBookingError(""); }}
          />
          {availabilityFailed ? (
            <Button variant="secondary" onClick={() => setRefresh(value => value + 1)}>Reload available times</Button>
          ) : course?.slots.length ? (
            <BookingTimes key={course.classId} slots={course.slots} value={selectedSlotId} busy={bookingBusy}
              onChange={id => { setSelectedSlotId(id); setBookingError(""); }} />
          ) : <p>No available slots. Check again later.</p>}
          {slot && <BookingSummary key={slot.revision} slot={slot} />}
        </div>
      </Dialog>

      <ToastRegion toasts={toasts} autoDismissMs={3000} onDismiss={dismissToast} />
    </>
  );
}
