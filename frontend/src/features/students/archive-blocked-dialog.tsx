import { Button, Dialog } from "../../components/ui";
import type { BlockingLesson } from "../../services/api";
import type { Student } from "./student-service";

const localTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Ho_Chi_Minh", dateStyle: "medium", timeStyle: "short",
});

export function ArchiveBlockedDialog({ student, lessons, onClose }: {
  student: Student; lessons: BlockingLesson[]; onClose: () => void;
}) {
  const pending = lessons.filter(l => !l.ongoing);
  const ongoing = lessons.find(l => l.ongoing);
  return (
    <Dialog open title="Complete attendance before archiving" onClose={onClose}
      description={ongoing
        ? student.fullName + " has a lesson in progress. Wait until it ends and complete attendance before archiving."
        : student.fullName + " has " + pending.length + (pending.length === 1 ? " past lesson" : " past lessons") +
          " with pending attendance. Complete attendance before archiving this student."}
      footer={<Button variant="secondary" onClick={onClose}>Cancel</Button>}>
      <div style={{ display: "grid", gap: "var(--space-4)", overflowWrap: "anywhere" }}>
        {lessons.map(l => (
          <div key={l.lessonId} style={{ display: "grid", gap: "var(--space-1)" }}>
            <strong>{l.className}</strong>
            <span>{localTime.formatRange(new Date(l.startsAt), new Date(l.endsAt))} (UTC+7)</span>
            {l.ongoing ? <strong>In progress</strong> :
              <a href={"/tutor/attendance?" + new URLSearchParams({ lessonId: l.lessonId, studentId: student.id })}
                target="_blank" rel="noopener noreferrer" aria-label={"Review attendance for " + l.className + " on " + localTime.format(new Date(l.startsAt)) + " (new tab)"}>
                Review attendance
              </a>}
          </div>
        ))}
        {pending.length > 0 && <small>Lessons open in a new tab. Return here and try archiving again after saving.</small>}
      </div>
    </Dialog>
  );
}
