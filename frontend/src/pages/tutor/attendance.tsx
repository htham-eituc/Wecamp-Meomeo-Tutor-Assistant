import { useServerQuery } from "../../hooks/use-server-query";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import { attendanceApi, attendanceError, vietnamDay, type AttendanceService } from "../../features/attendance/service";
import { LessonDetail } from "../../features/attendance/lesson-detail";
import { type Lesson } from "../../features/attendance/rules";
import { AttendanceMatrix } from "../../features/attendance/attendance-matrix";
import { PageHeader } from "../../components/common/page-header";
import { period } from "../../features/attendance/matrix";
import { Button, Banner } from "../../components/ui";
import { toISO, parseISO } from "../../lib/date";
import "../../features/attendance/attendance.css";

export function AttendancePage() {
  const { profile } = useAuth();
  return profile && <Attendance key={profile.id} service={attendanceApi} />;
}

function LoadFailure({ error, retry }: { error: unknown; retry: () => void }) {
  return <Banner tone="danger" action={<Button onClick={retry}>Retry</Button>}>
    {attendanceError(error, "Could not load lessons.")}
  </Banner>;
}

function Detail({ id, service, now, studentId, back }: {
  id: string; service: AttendanceService; now: Date; studentId?: string; back: (lesson?: Lesson) => void;
}) {
  const query = useServerQuery(["attendance", "detail", id], () => service.detail(id));
  const lesson = query.data;
  const error = query.error;
  const setLesson = query.setData;
  const [editorVersion, setEditorVersion] = useState(0);
  function reload() { void query.refetch().then(result => { if (result.isSuccess) setEditorVersion(value => value + 1); }); }
  if (error) return <>
    <PageHeader title="Attendance" />
    <LoadFailure error={error} retry={reload} />
    <Button onClick={() => back()}>Back to attendance</Button>
  </>;
  if (!lesson) return <>
    <PageHeader title="Attendance" />
    <p role="status">Loading attendance…</p>
    <Button onClick={() => back()}>Back to attendance</Button>
  </>;
  return <LessonDetail key={editorVersion} lesson={lesson} studentId={studentId} now={now} service={service}
    back={() => back(lesson)} onSaved={setLesson} reload={reload} />;
}

export function Attendance({ service }: { service: AttendanceService }) {
  const [restore, setRestore] = useState<{ lessonId: string; studentId?: string }>();
  const [params, set] = useSearchParams();
  const [now, clock] = useState(() => new Date());
  const classesQuery = useServerQuery(["attendance", "classes"], () => service.classes(), { staleTime: 300_000, enabled: !params.get("lessonId") });
  const classes = classesQuery.data;
  const today = vietnamDay(now);
  const requested = params.get("date");
  const date = requested && toISO(parseISO(requested)) === requested ? requested : today;
  const selected = params.get("lessonId");
  const studentId = params.get("studentId") || undefined;
  const view = params.get("view") === "month" ? "month" : "week";
  const classId = classes?.find(c => c.id === params.get("classId"))?.id ?? classes?.[0]?.id ?? "";
  const { start: from, next: to } = period(date, view);
  const query = useServerQuery(["attendance", "list", classId, from, to], () => service.list({ from, to, classId }), { enabled: !selected && Boolean(classId), staleTime: 30_000 });
  useEffect(() => {
    const timer = setInterval(() => clock(new Date()), 5000);
    return () => clearInterval(timer);
  }, []);
  function change(values: Record<string, string>) {
    const copy = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value) copy.set(key, value);
      else copy.delete(key);
    }
    if (values.lessonId) {
      setRestore({ lessonId: values.lessonId, studentId: values.studentId });
    } else if (values.lessonId === undefined) setRestore(undefined);
    set(copy, { replace: !values.lessonId });
  }
  if (selected) return <Detail key={selected} id={selected} service={service} now={now}
    studentId={studentId} back={lesson => change({
      lessonId: "", studentId: "", date: requested || lesson?.date || today,
      classId: lesson?.classId || params.get("classId") || classId,
    })} />;
  const current = { lessons: query.data, error: classesQuery.error ?? query.error };
  if (current?.error) return <section className="attendance">
    <PageHeader title="Attendance" />
    <LoadFailure error={current.error} retry={() => { void classesQuery.refetch(); void query.refetch(); }} />
  </section>;
  return (
    <section className="attendance">
      <PageHeader title="Attendance" />
      <AttendanceMatrix
        classes={classes ?? []}
        lessons={current?.lessons ?? []}
        loading={!classes || (!!classId && query.isPending)}
        now={now}
        today={today}
        date={date}
        classId={classId}
        view={view}
        change={change}
        restore={restore}
      />
    </section>
  );
}
