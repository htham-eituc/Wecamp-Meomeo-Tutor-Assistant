import { useEffect, useState, type CSSProperties } from "react";

import { cx } from "../../lib/cx";
import {
  WEEKDAYS,
  addDays,
  mondayOf,
  pad2,
  parseISO,
  toISO,
  toMinutes,
  type Lang,
} from "../../lib/date";
import type { CalendarSession } from "./calendar-types";
import { SessionBlock } from "./session-block";

type Positioned = {
  start: number;
  end: number;
  data: CalendarSession;
  lane: number;
  lanes: number;
  conflict: boolean;
};

/** Places sessions of one day side by side when they overlap. */
function layoutDay(
  items: Array<{ start: number; end: number; data: CalendarSession }>,
): Positioned[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  const output: Positioned[] = [];
  let cluster: Array<{ start: number; end: number; data: CalendarSession }> = [];
  let clusterEnd = -1;

  function flush() {
    if (!cluster.length) return;
    const lanes: number[] = [];
    const placed = cluster.map((item) => {
      let lane = 0;
      while (lanes[lane] != null && lanes[lane] > item.start) lane += 1;
      lanes[lane] = item.end;
      return { ...item, lane };
    });
    placed.forEach((item) => {
      output.push({ ...item, lanes: lanes.length, conflict: cluster.length > 1 });
    });
    cluster = [];
  }

  sorted.forEach((item) => {
    if (cluster.length && item.start >= clusterEnd) {
      flush();
      clusterEnd = -1;
    }
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.end);
  });
  flush();

  return output;
}

/** The current time, refreshed every minute. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

type WeekGridProps = {
  /** Any date in the week to show (yyyy-mm-dd). Defaults to this week. */
  weekStart?: string;
  sessions: CalendarSession[];
  /** yyyy-mm-dd of the highlighted day. Defaults to today. */
  today?: string;
  startHour?: number;
  endHour?: number;
  loading?: boolean;
  hourHeight?: number;
  selectedId?: string;
  onSelect?: (session: CalendarSession) => void;
  onSlotClick?: (date: string, time: string) => void;
  lang?: Lang;
  "aria-label"?: string;
  className?: string;
};

export function WeekGrid({
  weekStart,
  sessions,
  today = toISO(new Date()),
  startHour = 7,
  endHour = 21,
  loading = false,
  hourHeight = 56,
  selectedId,
  onSelect,
  onSlotClick,
  lang = "en",
  className,
  "aria-label": ariaLabel = "Week schedule",
}: WeekGridProps) {
  const now = useNow();
  const nowIso = toISO(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const showNow = nowMinutes >= startHour * 60 && nowMinutes < endHour * 60;
  const start = mondayOf(weekStart ? parseISO(weekStart) : new Date());
  const days = [0, 1, 2, 3, 4, 5, 6].map((offset) => addDays(start, offset));
  const hours: number[] = [];
  for (let hour = startHour; hour < endHour; hour += 1) hours.push(hour);
  const totalHeight = (endHour - startHour) * hourHeight;

  return (
    <div className={cx("pw-week", className)} role="group" aria-label={ariaLabel} aria-busy={loading}>
      <div className="pw-week__scroll">
        <div
          className="pw-week__inner"
          style={{ "--pw-hour": `${hourHeight}px` } as CSSProperties}
        >
          <div className="pw-week__head">
            <div className="pw-week__corner" />
            {days.map((day, index) => {
              const iso = toISO(day);
              return (
                <div key={iso} className={cx("pw-week__dayhead", iso === today && "is-today")}>
                  <span className="pw-week__wd">{WEEKDAYS[lang][index]}</span>
                  <span className="pw-week__dn pw-num">{day.getDate()}</span>
                </div>
              );
            })}
          </div>
          <div className="pw-week__body">
            <div className="pw-week__gutter" style={{ height: totalHeight }}>
              {hours.map((hour) => (
                <div key={hour} className="pw-week__hour pw-num" style={{ height: hourHeight }}>
                  <span>{pad2(hour)}:00</span>
                </div>
              ))}
            </div>
            {days.map((day, dayIndex) => {
              const iso = toISO(day);
              const items = sessions
                .filter((session) => session.date === iso)
                .map((session) => {
                  const startMin = toMinutes(session.start);
                  const endMin = session.end ? toMinutes(session.end) : startMin + 60;
                  return { start: startMin, end: endMin, data: session };
                });
              const laidOut = layoutDay(items);

              return (
                <div
                  key={iso}
                  className={cx("pw-week__col", iso === today && "is-today")}
                  style={{ height: totalHeight }}
                  onClick={
                    onSlotClick
                      ? (event) => {
                          if (event.target === event.currentTarget) {
                            const hour = startHour + Math.floor(event.nativeEvent.offsetY / hourHeight);
                            onSlotClick(iso, `${pad2(hour)}:00`);
                          }
                        }
                      : undefined
                  }
                >
                  {showNow && iso === nowIso && (
                    <div
                      className="pw-week__now"
                      style={{ top: ((nowMinutes - startHour * 60) * hourHeight) / 60 }}
                      aria-hidden="true"
                    />
                  )}
                  {loading && [1, 3, 5].includes(dayIndex) && (
                    <div
                      className="pw-week__session pw-week__session--loading"
                      style={{
                        top: Math.min((2 + dayIndex % 3) * hourHeight, Math.max(0, totalHeight - hourHeight)),
                        height: Math.min(hourHeight, totalHeight),
                        left: "6%",
                        width: "88%",
                      }}
                      aria-hidden="true"
                    >
                      <span /><span />
                    </div>
                  )}
                  {laidOut.map((item) => {
                    const duration = item.end - item.start;
                    const top = ((item.start - startHour * 60) * hourHeight) / 60;
                    const height = Math.max((duration * hourHeight) / 60 - 3, 28);
                    const session = item.data;
                    const time = session.end ? `${session.start} – ${session.end}` : session.start;
                    return (
                      <div
                        key={session.id}
                        className="pw-week__session"
                        style={{
                          top: top + 1,
                          height,
                          left: `${(item.lane / item.lanes) * 100}%`,
                          width: `${100 / item.lanes}%`,
                        }}
                      >
                        <SessionBlock
                          compact
                          conflict={item.conflict}
                          status={session.status}
                          note={session.note}
                          hasAbsences={session.hasAbsences}
                          student={session.student}
                          time={time}
                          title={`${time} · ${session.student}${session.subject ? " · " + session.subject : ""}`}
                          subject={duration >= 90 && item.lanes === 1 && !session.note ? session.subject : undefined}
                          selected={selectedId === session.id}
                          onClick={() => onSelect?.(session)}
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
