import { cx } from "../../lib/cx";
import {
  WEEKDAYS,
  addDays,
  formatDMY,
  mondayOf,
  monthLabel,
  toISO,
  type Lang,
} from "../../lib/date";
import type { CalendarSession, SessionStatus } from "./calendar-types";
import { Icon, type IconName } from "./icon";

const CHIP_ICON: Record<SessionStatus, IconName | null> = {
  present: "check",
  absent: "x",
  "no-show": "minus",
  makeup: "repeat",
  pending: "clock",
  cancelled: "x",
  scheduled: "clock",
  completed: "check",
};

type MonthGridProps = {
  year: number;
  /** 0 = January, 11 = December */
  month: number;
  sessions: CalendarSession[];
  loading?: boolean;
  today?: string;
  selectedDate?: string;
  onSelectDay?: (iso: string) => void;
  lang?: Lang;
  "aria-label"?: string;
  className?: string;
};

export function MonthGrid({
  year,
  month,
  sessions,
  loading = false,
  today = toISO(new Date()),
  selectedDate,
  onSelectDay,
  lang = "en",
  className,
  "aria-label": ariaLabel,
}: MonthGridProps) {
  const first = new Date(year, month, 1);
  const gridStart = mondayOf(first);
  const byDate: Record<string, CalendarSession[]> = {};
  sessions.forEach((session) => {
    (byDate[session.date] = byDate[session.date] ?? []).push(session);
  });

  let cells = Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));
  const rows = cells[35].getMonth() !== month ? 5 : 6;
  cells = cells.slice(0, rows * 7);

  return (
    <div
      className={cx("pw-month", className)}
      role="group"
      aria-label={ariaLabel ?? monthLabel(first, lang)}
      aria-busy={loading}
    >
      <div className="pw-month__head">
        {WEEKDAYS[lang].map((weekday) => (
          <div key={weekday} className="pw-month__wd">
            {weekday}
          </div>
        ))}
      </div>
      <div className="pw-month__grid">
        {cells.map((day) => {
          const iso = toISO(day);
          const list = [...(byDate[iso] ?? [])].sort((a, b) => (a.start < b.start ? -1 : 1));
          const outside = day.getMonth() !== month;
          return (
            <button
              key={iso}
              type="button"
              className={cx(
                "pw-month__cell",
                outside && "is-out",
                iso === today && "is-today",
                selectedDate === iso && "is-selected",
              )}
              aria-label={`${formatDMY(day)}${list.length ? `, ${list.length} sessions` : ""}`}
              aria-pressed={selectedDate === iso ? "true" : undefined}
              onClick={() => onSelectDay?.(iso)}
            >
              <span className="pw-month__dn pw-num">{day.getDate()}</span>
              {list.slice(0, 3).map((session) => {
                const status = session.status ?? "scheduled";
                const icon = CHIP_ICON[status];
                return (
                  <span key={session.id} className={cx("pw-mchip", `pw-mchip--${status}`, session.hasAbsences && "pw-mchip--has-absences")}>
                    {icon && <Icon name={icon} size={12} />}
                    <span className="pw-mchip__t pw-num">{session.start}</span>
                    <span className="pw-mchip__n">{session.student}{session.note ? ` · ${session.note}` : ""}</span>
                  </span>
                );
              })}
              {loading && !outside && !list.length && day.getDate() % 4 === 0 && (
                <span className="pw-month__loading-chip" aria-hidden="true" />
              )}
              {list.length > 3 && (
                <span className="pw-month__more">
                  {`+${list.length - 3}${lang === "vi" ? " buổi" : " more"}`}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
