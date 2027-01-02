import { useStudentClasses, useStudentSessions, useStudentBills } from "../../features/student-portal/queries";
import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import { Banner, Button, StatCard, StatusBadge, Tabs } from "../../components/ui";
import { TutorProfileButton } from '../../features/profile/tutor-profile-button';
import { BillCard } from "../../features/student-portal/bill-card";
import { RemainingCard } from "../../features/student-portal/remaining-card";
import { AttendanceHistoryTable, LessonScheduleTable } from "../../features/student-portal/lesson-lists";
import {
  attendanceCounts,
  enrollmentStatusOf,
  isPastLesson,
} from "../../features/student-portal/student-portal-service";
import { formatVND } from "../../lib/format";

/** One enrolled class: its schedule, the student's attendance and their tuition bills. */
export function StudentClassDetailPage() {
  const { classId = "" } = useParams();
  const navigate = useNavigate();
  const [tab, setTab] = useState("schedule");
  const classes = useStudentClasses();
  const cls = classes.data?.find(c => c.id === classId && c.enrollment !== null);
  const sessions = useStudentSessions(classId, undefined, Boolean(cls));
  const bills = useStudentBills(classId, Boolean(cls));
  const status = classes.isError || sessions.isError || bills.isError ? "error"
    : classes.isPending ? "loading" : !cls ? "missing" : sessions.isPending || bills.isPending ? "loading" : "ready";
  const data = useMemo(() => cls && sessions.data && bills.data ? { cls, lessons: sessions.data, bills: bills.data } : null, [cls, sessions.data, bills.data]);

  const upcoming = useMemo(() => data?.lessons.filter((l) => !isPastLesson(l)) ?? [], [data]);
  const history = useMemo(
    () => data?.lessons.filter((l) => isPastLesson(l)).reverse() ?? [],
    [data],
  );
  const counts = useMemo(() => attendanceCounts(history), [history]);

  const back = (
    <Button variant="secondary" icon="chevron-left" onClick={() => navigate("/student/classes")}>
      All classes
    </Button>
  );

  const enrollment = data ? enrollmentStatusOf(data.cls.enrollment) : null;

  return (
    <>
      <PageHeader title={data?.cls.name ?? "Class"} actions={back} />

      {status === "error" && (
        <Banner tone="danger" title="Could not load this class">
          Refresh the page to try again.
        </Banner>
      )}

      {status === "missing" && (
        <EmptyState
          title="Class not found"
          body="You can only open classes you are enrolled in. Pick one from your class list."
        />
      )}

      {(status === "loading" || data) && (
        <div className="student-section" aria-busy={status === "loading"}>
          {data && (
            <div className="student-class-head">
              <TutorProfileButton tutorId={data.cls.tutorId} name={data.cls.tutorName} avatarPath={data.cls.tutorAvatarPath} label />
              <span aria-hidden="true">·</span>
              <span>{data.cls.scheduleSummary}</span>
              {enrollment && <StatusBadge status={enrollment === "ACTIVE" ? "active" : enrollment === "UPCOMING" ? "upcoming" : "ended"} />}
            </div>
          )}

          <Tabs
            aria-label="Class sections"
            idPrefix="class-detail"
            activeId={tab}
            onChange={setTab}
            tabs={[
              { id: "schedule", label: "Schedule", count: data ? upcoming.length : undefined },
              { id: "attendance", label: "Attendance", count: data ? history.length : undefined },
              { id: "tuition", label: "Tuition", count: data ? data.bills.items.length : undefined },
            ]}
          />

          {status === "loading" && <p role="status">Loading class…</p>}

          {data && tab === "schedule" && <LessonScheduleTable lessons={upcoming} />}

          {data && tab === "attendance" && (
            <>
              <div className="student-stats-grid">
                <StatCard label="Present" value={String(counts.present)} icon="check-circle" />
                <StatCard label="Absent" value={String(counts.absent)} icon="x-circle" />
                <StatCard label="No-show" value={String(counts.noShow)} icon="minus" />
                <StatCard label="Not recorded yet" value={String(counts.unrecorded)} icon="clock" />
              </div>
              <AttendanceHistoryTable lessons={history} />
            </>
          )}

          {data && tab === "tuition" && (
            <>
              <div className="student-stats-grid">
                <StatCard label="Total billed" value={formatVND(data.bills.summary.total)} icon="file" />
                <StatCard label="Paid" value={formatVND(data.bills.summary.paid)} icon="check-circle" />
                <RemainingCard bills={data.bills.items} />
                {data.bills.prepaid.map((p) => (
                  <StatCard key={p.classId} label="Prepaid sessions" value={`${p.sessionsLeft} left`} icon="repeat" />
                ))}
              </div>
              {data.bills.items.length === 0 ? (
                <EmptyState
                  title="No tuition bills yet"
                  body="Bills appear here once your tutor issues them for this class."
                />
              ) : (
                <div className="student-bills">
                  {data.bills.items.map((bill) => (
                    <BillCard key={bill.id} bill={bill} />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
