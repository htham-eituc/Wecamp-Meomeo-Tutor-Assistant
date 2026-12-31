import { useContext, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import { BreadcrumbContext } from "../../components/layout/breadcrumb-context";
import { Banner, Button, Card, StatCard, StatusBadge, Tabs } from "../../components/ui";
import { TutorProfileButton } from '../../features/profile/tutor-profile-button';
import { BillCard } from "../../features/student-portal/bill-card";
import { RemainingCard } from "../../features/student-portal/remaining-card";
import { AttendanceHistoryTable, LessonScheduleTable } from "../../features/student-portal/lesson-lists";
import {
  attendanceCounts,
  enrollmentStatusOf,
  getStudentBills,
  isPastLesson,
  listStudentClasses,
  listStudentSessions,
  type StudentBillsSummary,
  type StudentClassItem,
  type StudentLessonItem,
} from "../../features/student-portal/student-portal-service";
import { formatVND } from "../../lib/format";
import { CLASS_TYPE_LABELS } from "../../services/class-service";

type Loaded = { cls: StudentClassItem; lessons: StudentLessonItem[]; bills: StudentBillsSummary };
type LoadState = { classId: string; status: "ready" | "missing" | "error"; data: Loaded | null };

/** One enrolled class: its schedule, the student's attendance and their tuition bills. */
export function StudentClassDetailPage() {
  const { classId = "" } = useParams();
  const navigate = useNavigate();
  const setBreadcrumbLabel = useContext(BreadcrumbContext)?.setPageLabel;
  const [loaded, setLoaded] = useState<LoadState | null>(null);
  const [tab, setTab] = useState("schedule");
  // Until the result for this class arrives (also after moving to another class), show loading.
  const current = loaded?.classId === classId ? loaded : null;
  const status = current?.status ?? "loading";
  const data = current?.data ?? null;

  useEffect(() => {
    setBreadcrumbLabel?.(data?.cls.name);
    return () => setBreadcrumbLabel?.(undefined);
  }, [setBreadcrumbLabel, data?.cls.name]);

  useEffect(() => {
    let cancelled = false;
    listStudentClasses()
      .then(async (classes) => {
        const cls = classes.find((c) => c.id === classId && c.enrollment !== null);
        if (!cls) {
          if (!cancelled) setLoaded({ classId, status: "missing", data: null });
          return;
        }
        const [lessons, bills] = await Promise.all([listStudentSessions(classId), getStudentBills(classId)]);
        if (!cancelled) setLoaded({ classId, status: "ready", data: { cls, lessons, bills } });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ classId, status: "error", data: null });
      });
    return () => {
      cancelled = true;
    };
  }, [classId]);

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

  if (status === "loading") {
    return (
      <Card padding="lg">
        <p>Loading class…</p>
      </Card>
    );
  }
  if (status === "error") {
    return (
      <>
        <PageHeader title="Class" actions={back} />
        <Banner tone="danger" title="Could not load this class">
          Refresh the page to try again.
        </Banner>
      </>
    );
  }
  if (status === "missing" || !data) {
    return (
      <>
        <PageHeader title="Class" actions={back} />
        <EmptyState
          title="Class not found"
          body="You can only open classes you are enrolled in. Pick one from your class list."
        />
      </>
    );
  }

  const { cls, bills } = data;
  const enrollment = enrollmentStatusOf(cls.enrollment);

  return (
    <>
      <PageHeader title={cls.name} description={CLASS_TYPE_LABELS[cls.classType]} actions={back} />

      <div className="student-section">
        <div className="student-class-head">
          <TutorProfileButton tutorId={cls.tutorId} name={cls.tutorName} avatarPath={cls.tutorAvatarPath} label />
          <span aria-hidden="true">·</span>
          <span>{cls.scheduleSummary}</span>
          {enrollment && <StatusBadge status={enrollment === "ACTIVE" ? "active" : enrollment === "UPCOMING" ? "upcoming" : "ended"} />}
        </div>

        <Tabs
          aria-label="Class sections"
          idPrefix="class-detail"
          activeId={tab}
          onChange={setTab}
          tabs={[
            { id: "schedule", label: "Schedule", count: upcoming.length },
            { id: "attendance", label: "Attendance", count: history.length },
            { id: "tuition", label: "Tuition", count: bills.items.length },
          ]}
        />

        {tab === "schedule" && <LessonScheduleTable lessons={upcoming} />}

        {tab === "attendance" && (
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

        {tab === "tuition" && (
          <>
            <div className="student-stats-grid">
              <StatCard label="Total billed" value={formatVND(bills.summary.total)} icon="file" />
              <StatCard label="Paid" value={formatVND(bills.summary.paid)} icon="check-circle" />
              <RemainingCard bills={bills.items} />
              {bills.prepaid.map((p) => (
                <StatCard key={p.classId} label="Prepaid sessions" value={`${p.sessionsLeft} left`} icon="repeat" />
              ))}
            </div>
            {bills.items.length === 0 ? (
              <EmptyState
                title="No tuition bills yet"
                body="Bills appear here once your tutor issues them for this class."
              />
            ) : (
              <div className="student-bills">
                {bills.items.map((bill) => (
                  <BillCard key={bill.id} bill={bill} />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
