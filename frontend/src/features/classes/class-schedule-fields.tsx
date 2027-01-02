import { useServerQuery } from "../../hooks/use-server-query";
import { useState } from "react";
import { Button, RadioGroup, Select, Switch } from "../../components/ui";
import { addDays, formatDMY, parseISO, toISO } from "../../lib/date";
import { fetchUpcomingLessons, type ClassSchedule, type ClassType, type UpcomingLesson } from "../../services/class-service";
import { localParts, schedulePayload } from "../../services/scheduling-service";
import { ScheduleFields } from "../scheduling/schedule-fields";
import { initialDraft, type Draft } from "../scheduling/schedule-model";

export type ScheduleChange = Omit<ClassSchedule, "requestId">;
type Props = {
  classId?: string;
  classType: ClassType;
  totalSessions: number;
  onChange: (value?: ScheduleChange) => void;
};

function lessonDraft(item: UpcomingLesson) {
  const { date, time } = localParts(item.startsAt);
  return { ...initialDraft(date), start: time, end: localParts(item.endsAt).time,
    scope: item.recurringScheduleId ? "future" : "one" };
}

function lessonLabel(item: UpcomingLesson) {
  const { date, start, end } = lessonDraft(item);
  return `${formatDMY(parseISO(date))}, ${start} - ${end}${item.availability ? " (open slot)" : ""}`;
}

export function ClassScheduleFields({ classId, classType, totalSessions, onChange }: Props) {
  const flexible = classType === "FLEXIBLE_PRIVATE";
  const today = localParts(new Date().toISOString()).date;
  const [draftOverride, setDraft] = useState<Draft>();
  const query = useServerQuery(["upcoming-lessons", classId], () => fetchUpcomingLessons(classId!), { enabled: Boolean(classId) && !flexible, staleTime: 30_000 });
  const items = query.data;
  const [originalOverride, setOriginal] = useState<UpcomingLesson>();
  const original = originalOverride ?? items?.[0];
  const draft = draftOverride ?? (original ? lessonDraft(original) : initialDraft(toISO(addDays(parseISO(today), 1))));
  const [enabled, setEnabled] = useState(false);
  const error = query.isError ? "Could not load upcoming lessons." : "";
  function publish(next: Draft) {
    setDraft(next);
    if (!original) {
      onChange(schedulePayload(next));
      return;
    }
    const { date, start, end } = lessonDraft(original);
    onChange(next.date === date && next.start === start && next.end === end ? undefined : {
      date: next.date, start: next.start, end: next.end, scope: next.scope,
      lessonId: original.id, originalStart: original.startsAt, originalEnd: original.endsAt,
      availability: original.availability,
    });
  }

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    const next = { ...draft, [key]: value };
    if (key === "date" && next.date && !draft.repeat) next.weekdays = initialDraft(next.date).weekdays;
    publish(next);
  }

  if (error) return <div role="alert">{error} <Button variant="ghost" onClick={() => {
    void query.refetch();
  }}>Retry</Button></div>;
  if (classId && !flexible && !items) return <p role="status">Loading schedule...</p>;

  return <section className="pw-radios" aria-label="Class schedule" style={{ borderTop: "1px solid var(--line)", paddingTop: "var(--space-4)" }}>
    {original ? <>
      <Select label="Upcoming lesson" value={original.id}
        options={items!.map(item => ({ value: item.id, label: lessonLabel(item) }))}
        onChange={e => {
          const selected = items!.find(item => item.id === e.target.value)!;
          setOriginal(selected);
          setDraft(lessonDraft(selected));
          onChange(undefined);
        }} />
      {original.recurringScheduleId && <RadioGroup legend="Apply changes to" value={draft.scope}
        onChange={value => update("scope", value)} options={[
          { value: "one", label: "This lesson only" },
          { value: "future", label: "This and following lessons", hint: "Shift the rest of this series by the same amount." },
        ]} />}
    </> : <Switch label={flexible ? "Add availability" : "Schedule lessons"}
      hint={flexible ? "Add open slots to Schedule for students to book." : "Save the dates and times to Schedule with this class."}
      checked={enabled} onChange={event => {
        const checked = event.target.checked;
        setEnabled(checked);
        if (checked) publish(classType === "COURSE" && totalSessions > 1 ? { ...draft, repeat: true, count: totalSessions } : draft);
        else onChange(undefined);
      }} />}
    {(original || enabled) && <>
      <ScheduleFields draft={draft} mode={original ? "reschedule" : "create"} update={update}
        min={today} showSlotErrors={!classId} individual={flexible ? publish : undefined} allowRepeat={classType !== "WORKSHOP"} />
      <small>All times are in Vietnam time (UTC+7). Saving updates your schedule.</small>
    </>}
  </section>;
}
