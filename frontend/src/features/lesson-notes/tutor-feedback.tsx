import { useServerQuery } from "../../hooks/use-server-query";
import { Button, Card } from "../../components/ui";
import { feedbackTime, getStudentFeedback, isSavedLesson } from "../../services/lesson-note-service";
import "./lesson-notes.css";

export function TutorFeedback({ lessonId }: { lessonId: string }) {
  return isSavedLesson(lessonId) ? <Feedback key={lessonId} lessonId={lessonId} /> : null;
}

function Feedback({ lessonId }: { lessonId: string }) {
  const query = useServerQuery(["student-feedback", lessonId], signal => getStudentFeedback(lessonId, signal));
  const result = query.isError ? null : query.data;

  const updated = result?.tutorNote && feedbackTime(result.noteUpdatedAt);
  // The host lesson dialog already displays class, tutor, date, time and topic.
  return <Card as="section" padding="sm" className="lesson-notes" aria-label="Tutor feedback">
    <h3>Tutor feedback</h3>
    {updated && <p>Last updated · {updated}</p>}
    {result === undefined ? <p role="status">Loading feedback…</p> : result === null ? <>
      <p role="alert">Could not load your feedback.</p>
      <Button variant="secondary" onClick={() => { void query.refetch(); }}>Retry</Button>
    </> : result.tutorNote?.trim()
      ? <div className="lesson-notes__latest">{result.tutorNote}</div>
      : <p>No feedback has been added for this lesson yet.</p>}
  </Card>;
}
