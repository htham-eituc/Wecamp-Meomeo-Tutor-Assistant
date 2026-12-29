import { Fragment, useRef } from "react";
import { LessonNotes, type NoteGuard } from "../lesson-notes/lesson-notes";
import { Avatar, Banner, Button, Card, Dialog, Icon, StatusBadge } from "../../components/ui";
import { parseISO, toMinutes } from "../../lib/date";
import { formatVND } from "../../lib/format";
import { attendanceSummary, CLASSES, isPrivateLesson, lessonStudents, type Lesson, type SchedulingClass } from "./schedule-model";

type Mark = "present" | "absent" | "pending" | "no_show";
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
  const guard = useRef<NoteGuard>(null);
  const protect = (action: () => void) => {
    if (guard.current) guard.current.request(action);
    else action();
  };
  const students = lesson.participants?.length ? lesson.participants :
    lessonStudents(lesson).map(studentName => ({ studentName, id: "", avatarPath: null, attendanceStatus: undefined }));
  const attendanceUrl = "/tutor/attendance?" + new URLSearchParams({
    lessonId: lesson.id, classId: lesson.classId, date: lesson.date,
  });
  const duration = toMinutes(lesson.end ?? lesson.start) - toMinutes(lesson.start);
  const canManage = !lesson.readOnly && !lesson.availability && (lesson.status === "scheduled" || lesson.status === "makeup");
  return <Dialog open className="lesson-details" size="lg" title={classes.find((item) => item.id === lesson.classId)?.name ?? lesson.student}
    description="Lesson details" onClose={() => protect(onClose)} footer={<>
      <Button variant="secondary" onClick={() => protect(onClose)}>Close</Button>
      {!lesson.readOnly && isPrivateLesson(lesson) && lesson.absentStudents.length > 0 && lesson.status !== "cancelled" && <Button icon="repeat" onClick={() => protect(onMakeup)}>Schedule make-up</Button>}
    </>}>
    <div className="pw-table__session"><Icon name="calendar" /><span>{new Intl.DateTimeFormat("en-US", {
      weekday: "long", month: "long", day: "numeric", year: "numeric",
    }).format(parseISO(lesson.date))}</span></div>
    <div className="pw-table__session"><Icon name="clock" /><span>{lesson.start}–{lesson.end} · {Math.floor(duration / 60)}h {duration % 60}m</span></div>
    <div className="pw-table__session"><StatusBadge status={lesson.status ?? "scheduled"} />
      {canManage && <>
        <Button variant="ghost" size="sm" icon="edit" onClick={() => protect(onReschedule)}>Reschedule lesson</Button>
        <Button variant="danger" size="sm" onClick={() => protect(onCancel)}>Cancel lesson</Button>
      </>}
    </div>
    {original && <Banner title="Linked make-up">Original lesson: {original.date}. Fee: {lesson.fee === "additional"
      ? `${formatVND(lesson.feePerStudent ?? lesson.amount ?? 0)} per student; ${formatVND(lesson.amount ?? 0)} total` : "included; no additional prepaid session deduction"}.</Banner>}
    <LessonNotes lessonId={lesson.availability ? "" : lesson.id} guard={guard}
      calendarParticipants={new Set(lesson.participants?.map(p => p.id))}>
      {(status, feedback, extra) => {
        const rows = students.map(({ id, studentName: name, avatarPath, attendanceStatus }, index) => {
          const mark: Mark = attendanceStatus ? (attendanceStatus === "PRESENT" ? "present" :
            attendanceStatus === "ABSENT" ? "absent" : attendanceStatus === "NO_SHOW" ? "no_show" : "pending") :
            lesson.absentStudents.includes(name) ? "absent" : lesson.presentStudents?.includes(name) ? "present" : "pending";
          return { key: id || String(index), name, avatarPath, mark,
            item: id ? feedback({ participantId: id }) : {} };
        });
        for (const student of extra) {
          rows.push({ key: student.enrollmentId, name: student.studentName, avatarPath: null, mark: "pending", item: feedback(student) });
        }
        const hasFeedback = rows.some(r => r.item.action);
        return <Card as="section" aria-label="Lesson attendance" padding="sm" className="pw-radios">
          <div className="pw-stat__top">
            <h3 className="heading">Attendance</h3>
            {!lesson.availability && <a href={attendanceUrl} onClick={event => {
              event.preventDefault();
              protect(() => window.location.assign(attendanceUrl));
            }}>Open attendance</a>}
          </div>
          <p>{attendanceSummary(lesson) ?? "Attendance not recorded"}</p>
          {status}
          <div className="pw-tablewrap feedback-table">
            <table className="pw-table">
              <caption className="pw-visually-hidden">Student attendance</caption>
              <thead><tr>
                <th scope="col">Student</th><th scope="col">Attendance</th>
                {hasFeedback && <th scope="col">Feedback</th>}
              </tr></thead>
              <tbody>{rows.map(({ key, name, avatarPath, mark, item }) => <Fragment key={key}>
                <tr className={item.editor ? "feedback-selected" : undefined}>
                  <td><div className="pw-table__session"><Avatar avatarPath={avatarPath} name={name} size="sm" /><span>{name}</span></div></td>
                  <td>{mark === "pending" ? "Not recorded" : mark === "no_show" ? "No-show" : <StatusBadge status={mark} />}</td>
                  {hasFeedback && <td>{item.action}</td>}
                </tr>
                {item.editor && <tr className="feedback-expanded"><td colSpan={3}>{item.editor}</td></tr>}
              </Fragment>)}</tbody>
            </table>
          </div>
        </Card>;
      }}
    </LessonNotes>
    <Card padding="sm"><details>
      <summary className="pw-table__session"><Icon name="repeat" />Change history<Icon name="chevron-down" /></summary>
      {lesson.history.length ? <ul>{lesson.history.map((entry, index) => <li key={index}>{entry}</li>)}</ul> : <p>No changes yet.</p>}
    </details></Card>
  </Dialog>;
}
