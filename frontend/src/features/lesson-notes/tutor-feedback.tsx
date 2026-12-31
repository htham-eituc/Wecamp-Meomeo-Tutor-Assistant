import { useEffect, useState } from "react";
import { Button, Card } from "../../components/ui";
import { feedbackTime, getStudentFeedback, isSavedLesson, type StudentFeedback } from "../../services/lesson-note-service";
import "./lesson-notes.css";

export function TutorFeedback({ lessonId }: { lessonId: string }) {
  return isSavedLesson(lessonId) ? <Feedback key={lessonId} lessonId={lessonId} /> : null;
}

function Feedback({ lessonId }: { lessonId: string }) {
  const [result, setResult] = useState<StudentFeedback | null>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    getStudentFeedback(lessonId, controller.signal).then(
      data => { if (!controller.signal.aborted) setResult(data); },
      () => { if (!controller.signal.aborted) setResult(null); },
    );
    return () => controller.abort();
  }, [lessonId, attempt]);

  const updated = result?.tutorNote && feedbackTime(result.noteUpdatedAt);
  // The host lesson dialog already displays class, tutor, date, time and topic.
  return <Card as="section" padding="sm" className="lesson-notes" aria-label="Tutor feedback">
    <h3>Tutor feedback</h3>
    {updated && <p>Last updated · {updated}</p>}
    {result === undefined ? <p role="status">Loading feedback…</p> : result === null ? <>
      <p role="alert">Could not load your feedback.</p>
      <Button variant="secondary" onClick={() => { setResult(undefined); retry(n => n + 1); }}>Retry</Button>
    </> : result.tutorNote?.trim()
      ? <div className="lesson-notes__latest">{result.tutorNote}</div>
      : <p>No feedback has been added for this lesson yet.</p>}
  </Card>;
}
