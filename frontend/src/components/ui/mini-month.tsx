import { cx } from "../../lib/cx";
import { WEEKDAYS, addDays, formatDMY, mondayOf, monthLabel, toISO, type Lang } from "../../lib/date";
import { Button } from "./button";
type MiniMonthProps = {
  view: Date;
  onView?: (view: Date) => void;
  value?: string;
  min?: string;
  max?: string;
  today?: string;
  lang?: Lang;
  monthOnly?: boolean;
  selectMonth?: boolean;
  fluid?: boolean;
  onPick: (iso: string) => void;
};

export function MiniMonth({ view, onView, value, min, max, today = toISO(new Date()), lang = "en", monthOnly, selectMonth, fluid, onPick }: MiniMonthProps) {
  const first = new Date(view.getFullYear(), view.getMonth(), 1);
  const gridStart = mondayOf(first);
  const cells = Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));

  return (
    <div className={fluid ? "pw-field" : "pw-mini"} role="group" aria-label={monthLabel(first, lang)}>
      <div className="pw-mini__bar">
        {onView && <Button
          variant="ghost"
          size="sm"
          iconOnly
          icon="chevron-left"
          aria-label="Previous month"
          onClick={() => onView(new Date(first.getFullYear(), first.getMonth() - 1, 1))}
        />}
        <h3 className="pw-mini__title" aria-live="polite">
          {monthOnly ? new Intl.DateTimeFormat(lang === "vi" ? "vi-VN" : "en-GB", { month: "long" }).format(first) : monthLabel(first, lang)}
        </h3>
        {onView && <Button
          variant="ghost"
          size="sm"
          iconOnly
          icon="chevron-right"
          aria-label="Next month"
          onClick={() => onView(new Date(first.getFullYear(), first.getMonth() + 1, 1))}
        />}
      </div>
      {selectMonth ? (
        <div className="pw-mini__month-actions">
          <Button size="sm" variant="ghost" iconOnly icon="chevron-left" aria-label="Previous year" onClick={() => onView?.(new Date(first.getFullYear() - 1, first.getMonth(), 1))} />
          <Button size="sm" data-month-confirm onClick={() => onPick(toISO(first))}>Select month</Button>
          <Button size="sm" variant="ghost" iconOnly icon="chevron-right" aria-label="Next year" onClick={() => onView?.(new Date(first.getFullYear() + 1, first.getMonth(), 1))} />
        </div>
      ) : <div className="pw-mini__grid" role="grid">
        {WEEKDAYS[lang].map((weekday) => (
          <div key={weekday} className="pw-mini__wd" role="columnheader">
            {weekday}
          </div>
        ))}
        {cells.map((day) => {
          const iso = toISO(day);
          const disabled = (min && iso < min) || (max && iso > max);
          return (
            <button
              key={iso}
              type="button"
              disabled={!!disabled}
              className={cx(
                "pw-mini__day pw-num",
                day.getMonth() !== first.getMonth() && "is-out",
                iso === today && "is-today",
                iso === value && "is-selected",
              )}
              aria-pressed={iso === value}
              aria-label={formatDMY(day)}
              onClick={() => onPick(iso)}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>}
    </div>
  );
}
