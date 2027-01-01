import { useEffect, useState } from "react";
import { Button, SlotPicker } from "../../components/ui";
import { parseISO } from "../../lib/date";
import type { BookingClass } from "./student-portal-api";
import "./booking-times.css";

const PAGE_SIZE = 5;
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short" });
const month = new Intl.DateTimeFormat("en-GB", { month: "short" });
const fullDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "full" });

type Props = {
  slots: BookingClass["slots"];
  value: string;
  busy: boolean;
  onChange: (id: string) => void;
};

export function BookingTimes({ slots, value, busy, onChange }: Props) {
  const [day, setDay] = useState("");
  const dates = [...new Set(slots.map(slot => slot.date))].sort();
  const selected = slots.find(slot => slot.id === value)?.date ?? (dates.includes(day) ? day : dates[0]);
  const offset = Math.floor(dates.indexOf(selected) / PAGE_SIZE) * PAGE_SIZE;
  const visible = dates.slice(offset, offset + PAGE_SIZE);

  function choose(date: string) {
    if (date !== selected) {
      setDay(date);
      onChange("");
    }
  }

  return <fieldset className="pw-fieldset booking-times" disabled={busy}>
    <div className="pw-stat__top">
      <span className="pw-label">Available dates</span>
      {dates.length > PAGE_SIZE && <div className="booking-times__pages">
        <Button variant="ghost" size="sm" iconOnly icon="chevron-left" aria-label="Previous dates"
          disabled={!offset} onClick={() => choose(dates[offset - PAGE_SIZE])} />
        <span className="pw-num">{offset + 1}–{offset + visible.length} of {dates.length}</span>
        <Button variant="ghost" size="sm" iconOnly icon="chevron-right" aria-label="Next dates"
          disabled={offset + PAGE_SIZE >= dates.length} onClick={() => choose(dates[offset + PAGE_SIZE])} />
      </div>}
    </div>
    <div className="booking-times__dates" role="group" aria-label="Available dates">
      {visible.map(date => {
        const local = parseISO(date);
        return <button type="button" key={date} aria-label={fullDate.format(local)}
          className="booking-times__date" aria-pressed={date === selected} onClick={() => choose(date)}>
          <span>{weekday.format(local)}</span>
          <strong className="pw-num">{date.slice(-2)}</strong>
          <span>{month.format(local)}</span>
        </button>;
      })}
    </div>
    <div aria-live="polite">
      <SlotPicker value={value} onChange={onChange} days={[{
        label: "Times · " + fullDate.format(parseISO(selected)),
        slots: slots.filter(s => s.date === selected).map(s => ({ id: s.id, time: s.time + " – " + s.end })),
      }]} />
    </div>
  </fieldset>;
}

const deadlineFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Ho_Chi_Minh", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});

export function BookingSummary({ slot }: {
  slot: BookingClass["slots"][number];
}) {
  const deadline = Date.parse(slot.date + "T" + slot.time + ":00+07:00") - 2 * 3600000;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (deadline < now) return;
    const timer = window.setTimeout(() => setNow(Date.now), Math.min(deadline - Date.now() + 1, 86400000));
    return () => window.clearTimeout(timer);
  }, [deadline, now]);

  return (
    <strong className="booking-summary" aria-live="polite">
      {now <= deadline ? `Free cancellation until ${deadlineFormat.format(deadline)}` : "Cancellation unavailable within 2 hours of the lesson."}
    </strong>
  );
}
