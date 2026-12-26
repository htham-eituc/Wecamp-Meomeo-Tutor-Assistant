import { Link, useNavigate } from "react-router-dom";

import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import { Badge, Button, Card, StatCard, StatusBadge } from "../../components/ui";
import {
  DASHBOARD_LINKS,
  getDashboardLessons,
  getDashboardStats,
  getUnpaidBills,
} from "../../features/dashboard/dashboard-service";
import {
  attendanceLessonLink,
  formatDueLabel,
  formatLaterLabel,
  formatPercent,
  formatPeriod,
  isOverdue,
  lessonPhase,
  pickNextLesson,
  splitLessons,
  topUnpaidBills,
  viewAllBillsLabel,
} from "../../features/dashboard/logic";
import { SectionBody } from "../../features/dashboard/section-body";
import { TrendsSection } from "../../features/dashboard/trends-section";
import { useSection } from "../../features/dashboard/use-section";
import type { DashboardLesson, DashboardStats, UnpaidBill } from "../../features/dashboard/types";
import "../../features/dashboard/dashboard.css";
import { formatDMY } from "../../lib/date";
import { formatVND } from "../../lib/format";

function Metrics() {
  const { state, retry } = useSection(getDashboardStats);
  return (
    <div className="dash-metrics-wrap">
      <SectionBody<DashboardStats>
        name="key figures"
        state={state}
        onRetry={retry}
        isEmpty={() => false}
        empty={null}
      >
        {(stats) => (
          <div className="dash-metrics">
            <Link className="dash-metric" to={DASHBOARD_LINKS.students}>
              <StatCard label="Active students" value={String(stats.activeStudents)} icon="users" />
            </Link>
            <Link className="dash-metric" to={DASHBOARD_LINKS.attendance}>
              <StatCard
                label="Attendance rate"
                value={formatPercent(stats.attendanceRate)}
                hint="This month"
                icon="check-circle"
              />
            </Link>
            <Link className="dash-metric" to={DASHBOARD_LINKS.billedTuition}>
              <StatCard
                label="Billed revenue"
                value={formatVND(stats.billedRevenue)}
                hint="This month"
                icon="wallet"
              />
            </Link>
            <Link className="dash-metric dash-metric--strong" to={DASHBOARD_LINKS.unpaidTuition}>
              <StatCard
                label="Unpaid bills"
                value={String(stats.unpaidCount)}
                hint={`${formatVND(stats.unpaidAmount)} outstanding`}
                icon="alert"
              />
            </Link>
          </div>
        )}
      </SectionBody>
    </div>
  );
}

function PhaseBadge({ lesson, now }: { lesson: DashboardLesson; now: Date }) {
  const phase = lessonPhase(lesson, now);
  if (phase === "in-progress") {
    return (
      <Badge tone="success" icon="clock">
        In progress
      </Badge>
    );
  }
  if (phase === "awaiting-confirmation") {
    return (
      <Badge tone="warning" icon="alert">
        Awaiting confirmation
      </Badge>
    );
  }
  return <StatusBadge status={phase} />;
}

function Lessons() {
  const { state, retry } = useSection(getDashboardLessons);
  const navigate = useNavigate();
  const now = new Date();

  return (
    <Card as="section" className="dash-section" aria-labelledby="dash-lessons-title">
      <div className="dash-section__head">
        <h2 id="dash-lessons-title" className="dash-section__title">
          Today's lessons
        </h2>
        <Link className="dash-link" to={DASHBOARD_LINKS.calendar}>
          View calendar
        </Link>
      </div>
      <SectionBody<DashboardLesson[]>
        name="lessons"
        state={state}
        onRetry={retry}
        isEmpty={(lessons) => lessons.length === 0}
        empty={<EmptyState title="No lessons today" body="Lessons you schedule will show up here." />}
      >
        {(lessons) => {
          const { today, later } = splitLessons(lessons, now);
          const next = pickNextLesson(today, now);
          return (
            <>
              {today.length === 0 ? (
                <EmptyState title="No lessons today" body="Lessons you schedule will show up here." />
              ) : (
                <ul className="dash-list">
                  {today.map((lesson) => (
                    <li
                      key={lesson.id}
                      className={`dash-row${lessonPhase(lesson, now) === "cancelled" ? " dash-row--cancelled" : ""}`}
                    >
                      <div className="dash-row__main">
                        <span className="dash-row__title">{lesson.className}</span>
                        <span className="dash-row__meta">
                          <span>
                            {lesson.startTime} to {lesson.endTime}
                          </span>
                          <span>
                            {lesson.studentCount} {lesson.studentCount === 1 ? "student" : "students"}
                          </span>
                        </span>
                      </div>
                      <div className="dash-row__side">
                        <PhaseBadge lesson={lesson} now={now} />
                        {next?.id === lesson.id && (
                          <Button
                            size="sm"
                            icon="check"
                            aria-label={`Take attendance for ${lesson.className} at ${lesson.startTime}`}
                            onClick={() => navigate(attendanceLessonLink(DASHBOARD_LINKS.attendance, lesson))}
                          >
                            Take attendance
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <h3 className="dash-subtitle">Later this week</h3>
              {later.length === 0 ? (
                <p className="dash-row__meta">No more lessons this week.</p>
              ) : (
                <ul className="dash-list">
                  {later.map((lesson) => (
                    <li key={lesson.id} className="dash-row">
                      <div className="dash-row__main">
                        <span className="dash-row__title">{lesson.className}</span>
                        <span className="dash-row__meta">{formatLaterLabel(lesson)}</span>
                      </div>
                      <span className="dash-row__meta">
                        {lesson.studentCount} {lesson.studentCount === 1 ? "student" : "students"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          );
        }}
      </SectionBody>
    </Card>
  );
}

function UnpaidBills() {
  const { state, retry } = useSection(getUnpaidBills);
  const now = new Date();

  return (
    <Card as="section" className="dash-section" aria-labelledby="dash-unpaid-title">
      <div className="dash-section__head">
        <h2 id="dash-unpaid-title" className="dash-section__title">
          Unpaid bills
        </h2>
      </div>
      <SectionBody<UnpaidBill[]>
        name="unpaid bills"
        state={state}
        onRetry={retry}
        isEmpty={(bills) => bills.length === 0}
        empty={<EmptyState title="No unpaid bills" body="Every bill is paid." />}
      >
        {(bills) => {
          const shown = topUnpaidBills(bills, now);
          return (
            <>
              <ul className="dash-list">
                {shown.map((bill) => (
                  <li key={bill.id} className="dash-row">
                    <div className="dash-row__main">
                      <span className="dash-row__title">{bill.studentName}</span>
                      <span className="dash-row__meta">
                        {bill.className} · {formatPeriod(bill.period)}
                      </span>
                      {isOverdue(bill.dueDate, now) ? (
                        <Badge tone="danger" icon="alert">
                          {formatDueLabel(bill.dueDate, now)}
                        </Badge>
                      ) : (
                        <span className="dash-row__meta">{formatDueLabel(bill.dueDate, now)}</span>
                      )}
                    </div>
                    <span className="dash-row__amount pw-num">{formatVND(bill.amount)}</span>
                  </li>
                ))}
              </ul>
              <div className="dash-section__foot">
                <span className="dash-row__meta">
                  Showing {shown.length} of {bills.length}
                </span>
                <Link className="dash-link" to={DASHBOARD_LINKS.unpaidTuition}>
                  {viewAllBillsLabel(bills.length)}
                </Link>
              </div>
            </>
          );
        }}
      </SectionBody>
    </Card>
  );
}

export function DashboardPage() {
  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Today's lessons, unpaid tuition and key figures."
        actions={<span className="dash-date">{formatDMY(new Date())}</span>}
      />
      <Metrics />
      <div className="dash-columns">
        <Lessons />
        <UnpaidBills />
      </div>
      <TrendsSection />
    </>
  );
}
