import { Avatar, Banner, Button, Card, Dialog, Icon, StatusBadge, Table } from "../../components/ui";
import { parseISO, toMinutes } from "../../lib/date";
import { formatVND } from "../../lib/format";
import { attendanceSummary, CLASSES, isPrivateLesson, lessonStudents, type Lesson, type SchedulingClass } from "./schedule-model";

type Attendance = Record<string, "present" | "absent" | "pending">;
type Props = {
  lesson: Lesson;
  classes?: SchedulingClass[];
  original?: Lesson;
  onClose: () => void;
  onReschedule: () => void;
  onCancel: () => void;
  onMakeup: () => void;
};
export function LessonDetails({ lesson, original, classes = CLASSES, onClose, onReschedule, onCancel, onMakeup }: Props) {
  const students = lessonStudents(lesson);
  const recorded = Object.fromEntries(students.map((student) => [student,
    lesson.absentStudents.includes(student) ? "absent" : lesson.presentStudents?.includes(student) ? "present" : "pending",
  ])) as Attendance;
  const duration = toMinutes(lesson.end ?? lesson.start) - toMinutes(lesson.start);
  const canManage = !lesson.readOnly && !lesson.availability && (lesson.status === "scheduled" || lesson.status === "makeup");
  return <Dialog open size="lg" title={classes.find((item) => item.id === lesson.classId)?.name ?? lesson.student}
    description="Lesson details" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Close</Button>
      {!lesson.readOnly && isPrivateLesson(lesson) && lesson.absentStudents.length > 0 && lesson.status !== "cancelled" && <Button icon="repeat" onClick={onMakeup}>Schedule make-up</Button>}
    </>}>
    <div className="pw-table__session"><Icon name="calendar" /><span>{new Intl.DateTimeFormat("en-US", {
      weekday: "long", month: "long", day: "numeric", year: "numeric",
    }).format(parseISO(lesson.date))}</span></div>
    <div className="pw-table__session"><Icon name="clock" /><span>{lesson.start}–{lesson.end} · {Math.floor(duration / 60)}h {duration % 60}m</span></div>
    <div className="pw-table__session"><StatusBadge status={lesson.status ?? "scheduled"} />
      {canManage && <>
        <Button variant="ghost" size="sm" icon="edit" onClick={onReschedule}>Reschedule lesson</Button>
        <Button variant="danger" size="sm" onClick={onCancel}>Cancel lesson</Button>
      </>}
    </div>
    {original && <Banner title="Linked make-up">Original lesson: {original.date}. Fee: {lesson.fee === "additional"
      ? `${formatVND(lesson.feePerStudent ?? lesson.amount ?? 0)} per student; ${formatVND(lesson.amount ?? 0)} total` : "included; no additional prepaid session deduction"}.</Banner>}
    <Card as="section" aria-label="Lesson attendance" padding="sm" className="pw-radios">
      <div className="pw-stat__top">
        <h3 className="heading">Attendance</h3>
        {!lesson.availability && <a href={"/tutor/attendance?" + new URLSearchParams({ lessonId: lesson.id, classId: lesson.classId, date: lesson.date })}>Open attendance</a>}
      </div>
      <p>{attendanceSummary(lesson) ?? "Attendance not recorded"}</p>
      <Table caption="Student attendance" rowKey="name" rows={students.map((name) => ({ name }))} columns={[
        { key: "name", header: "Student", render: ({ name }) => <div className="pw-table__session"><Avatar name={name} size="sm" /><span>{name}</span></div> },
        { key: "attendance", header: "Attendance", render: ({ name }) => recorded[name] === "pending" ? "Not recorded" : <StatusBadge status={recorded[name]} /> },
      ]} />
    </Card>
    <Card padding="sm"><details>
      <summary className="pw-table__session"><Icon name="repeat" />Change history<Icon name="chevron-down" /></summary>
      {lesson.history.length ? <ul>{lesson.history.map((entry, index) => <li key={index}>{entry}</li>)}</ul> : <p>No changes yet.</p>}
    </details></Card>
  </Dialog>;
}
