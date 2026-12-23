import { StatusBadge, Table, type TableColumn } from "../../components/ui";
import { formatDMY, parseISO } from "../../lib/date";
import { ATTENDANCE_LABELS, type StudentLessonItem } from "./student-portal-service";

const when = (lesson: StudentLessonItem) => (
  <span className="pw-num">
    {formatDMY(parseISO(lesson.date))} · {lesson.start}
    {lesson.end ? ` – ${lesson.end}` : ""}
  </span>
);

const SCHEDULE_COLUMNS: TableColumn<StudentLessonItem>[] = [
  { key: "date", header: "Date & time", render: when },
  {
    key: "topic",
    header: "Topic",
    render: (lesson) => (
      <>
        {lesson.topic ?? "-"}
        {lesson.cancellationReason && <div className="student-lesson__reason">Cancelled: {lesson.cancellationReason}</div>}
        {lesson.makeUpFor && (
          <div className="student-lesson__reason">Make-up for {formatDMY(parseISO(lesson.makeUpFor))}</div>
        )}
      </>
    ),
  },
  { key: "status", header: "Status", render: (lesson) => <StatusBadge status={lesson.status ?? "scheduled"} /> },
];

const ATTENDANCE_COLUMNS: TableColumn<StudentLessonItem>[] = [
  { key: "date", header: "Date & time", render: when },
  { key: "topic", header: "Topic", render: (lesson) => lesson.topic ?? "-" },
  {
    key: "attendance",
    header: "Attendance",
    render: (lesson) =>
      lesson.attendance === "PRESENT" || lesson.attendance === "ABSENT" || lesson.attendance === "NO_SHOW" ? (
        <StatusBadge status={lesson.attendance === "PRESENT" ? "present" : "absent"} />
      ) : (
        <span className="student-lesson__muted">{ATTENDANCE_LABELS[lesson.attendance ?? "PENDING"]}</span>
      ),
  },
  { key: "note", header: "Tutor note", render: (lesson) => lesson.tutorNote ?? "-" },
];

/** Upcoming and cancelled lessons of one class. */
export function LessonScheduleTable({ lessons }: { lessons: StudentLessonItem[] }) {
  return (
    <Table<StudentLessonItem>
      caption="Lesson schedule"
      rowKey="id"
      rows={lessons}
      columns={SCHEDULE_COLUMNS}
      empty="No upcoming lessons."
    />
  );
}

/** Lessons that have taken place, newest first, with what the tutor recorded. */
export function AttendanceHistoryTable({ lessons }: { lessons: StudentLessonItem[] }) {
  return (
    <Table<StudentLessonItem>
      caption="Attendance history"
      rowKey="id"
      rows={lessons}
      columns={ATTENDANCE_COLUMNS}
      empty="No lessons have taken place yet."
    />
  );
}
