import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import { attendanceFor, type AttendanceService } from "../../features/attendance/service";
import { LessonDetail, Delivery } from "../../features/attendance/lesson-detail";
import { readOnly, type Lesson } from "../../features/attendance/rules";
import { PageHeader } from "../../components/common/page-header";
import { EmptyState } from "../../components/common/empty-state";
import { Button, DatePicker, Select, Banner, Card } from "../../components/ui";
import { toISO, parseISO, addDays } from "../../lib/date";
import "../../features/attendance/attendance.css";

export function AttendancePage() {
  const { profile } = useAuth();
  return profile && <Attendance key={profile.id} service={attendanceFor(profile.id)} />;
}

export function Attendance({ service }: { service: AttendanceService }) {
  const [params, set] = useSearchParams();
  const [now, clock] = useState(() => new Date());
  const [lessons, load] = useState<Lesson[]>();
  const [error, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    service.list().then(
      (data) => {
        if (active) load(data);
      },
      () => {
        if (active) fail(true);
      },
    );
    const timer = setInterval(() => clock(new Date()), 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [service, attempt]);
  if (error)
    return (
      <Banner
        tone="danger"
        action={
          <Button
            onClick={() => {
              fail(false);
              retry(attempt + 1);
            }}
          >
            Retry
          </Button>
        }
      >
        Could not load lessons.
      </Banner>
    );
  if (!lessons) return <p role="status">Loading attendance…</p>;
  const today = toISO(now);
  const requested = params.get("date");
  const date = requested && toISO(parseISO(requested)) === requested ? requested : today;
  const filter = params.get("class") || "";
  const status = params.get("status") || "";
  const selected = params.get("lessonId");
  function change(values: Record<string, string>) {
    const copy = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value) copy.set(key, value);
      else copy.delete(key);
    }
    set(copy, { replace: !values.lessonId });
  }
  const back = () =>
    change({
      lessonId: "",
      date: params.get("date") || lessons.find((l) => l.id === selected)?.date || "",
    });
  if (selected) {
    const lesson = lessons.find((l) => l.id === selected);
    return lesson ? (
      <LessonDetail
        key={lesson.id}
        lesson={lesson}
        now={now}
        service={service}
        back={back}
        onSaved={(updated) => load((old) => old?.map((l) => (l.id === updated.id ? updated : l)))}
      />
    ) : (
      <EmptyState
        title="Lesson unavailable"
        action={<Button onClick={back}>Back to attendance</Button>}
      />
    );
  }
  const classes = [...new Set(lessons.map((l) => l.name))].sort();
  const daily = lessons.filter((l) => l.date === date);
  const visible = daily.filter(
    (l) => (!filter || l.name === filter) && (!status || l.status === status),
  );
  const pending = visible.filter(
    (l) => !readOnly(l, now) && l.roster.some((p) => p.mark === "Pending"),
  ).length;
  return (
    <section className="attendance">
      <PageHeader title="Attendance" />
      <div className="att-tools">
        <div className="att-date">
          <Button
            variant="secondary"
            iconOnly
            icon="chevron-left"
            aria-label="Previous day"
            onClick={() => change({ date: toISO(addDays(parseISO(date), -1)) })}
          />
          <DatePicker
            key={date}
            label="Lesson date"
            value={date}
            onChange={(date) => change({ date })}
          />
          <Button
            variant="secondary"
            iconOnly
            icon="chevron-right"
            aria-label="Next day"
            onClick={() => change({ date: toISO(addDays(parseISO(date), 1)) })}
          />
          <Button variant="ghost" onClick={() => change({ date: "" })}>
            Today
          </Button>
        </div>
        <Select label="Class" value={filter} onChange={(e) => change({ class: e.target.value })}>
          <option value="">All classes</option>
          {classes.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Select>
        <Select
          label="Lesson status"
          value={status}
          onChange={(e) => change({ status: e.target.value })}
        >
          <option value="">All statuses</option>
          {["Scheduled", "Completed", "Canceled"].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Select>
      </div>
      {visible.length ? (
        <>
          <div className="att-between">
            <strong>
              {date === today
                ? "Today"
                : parseISO(date).toLocaleDateString("en-GB", {
                    weekday: "long",
                    day: "numeric",
                    month: "short",
                  })}{" "}
              · {visible.length} {visible.length === 1 ? "lesson" : "lessons"}
            </strong>
            <span role="status">{pending} with pending attendance</span>
          </div>
          <Card padding="none">
            {visible.map((l) => {
              const count = l.roster.filter((p) => p.mark !== "Pending").length;
              const locked = readOnly(l, now);
              const action =
                locked || l.status === "Completed"
                  ? "View"
                  : count || l.revision
                    ? "Continue"
                    : "Mark attendance";
              return (
                <article key={l.id} className="att-row">
                  <strong>{l.time}</strong>
                  <div>
                    <strong>{l.name}</strong>
                    <small>
                      {l.kind}
                      {l.includedFor ? " · Included make-up" : ""}
                    </small>
                  </div>
                  <Delivery lesson={l} />
                  <div>
                    {l.status === "Canceled" ? (
                      "—"
                    ) : !l.roster.length ? (
                      "Empty roster"
                    ) : locked ? (
                      "Upcoming"
                    ) : (
                      <>
                        {count} of {l.roster.length} marked
                        <progress
                          aria-label={l.name + " attendance"}
                          value={count}
                          max={l.roster.length}
                        />
                      </>
                    )}
                  </div>
                  <Button
                    variant={action === "Mark attendance" ? "primary" : "secondary"}
                    aria-label={action + " · " + l.name + " " + l.time}
                    onClick={() => change({ lessonId: l.id })}
                  >
                    {action}
                  </Button>
                </article>
              );
            })}
          </Card>
        </>
      ) : (
        <EmptyState
          title={daily.length ? "No matching lessons" : "No lessons on this date"}
          action={
            <Button
              variant="secondary"
              onClick={() =>
                change(daily.length ? { class: "", status: "" } : { date: "", class: "", status: "" })
              }
            >
              {daily.length ? "Clear filters" : "Show today"}
            </Button>
          }
        />
      )}
    </section>
  );
}
