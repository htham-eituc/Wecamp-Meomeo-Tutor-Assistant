import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

import { useOutsideClick } from "../../hooks/use-outside-click";
import { cx } from "../../lib/cx";
import { formatDMY, monthLabel, parseISO, toISO, type Lang } from "../../lib/date";
import { MiniMonth } from "./mini-month";
import { FieldShell } from "./field-shell";
import { Icon } from "./icon";
import { Button } from "./button";
import { Select } from "./select";

type DatePickerProps = {
  label?: string;
  /** yyyy-mm-dd */
  value?: string;
  onChange?: (iso: string) => void;
  min?: string;
  max?: string;
  hint?: string;
  error?: string;
  today?: string;
  lang?: Lang;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
  precision?: "day" | "month" | "month-grid";
};

const monthKeys: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 };

function MonthYearPicker({ view, value, today, lang, onYear, onPick }: {
  view: Date; value?: string; today: string; lang: Lang; onYear: (year: number) => void; onPick: (day: string) => void;
}) {
  const year = view.getFullYear();
  const thisMonth = today.slice(0, 7);
  const thisYear = Number(today.slice(0, 4));
  const firstYear = Math.min(year, thisYear - 20);
  const lastYear = Math.max(year, thisYear + 20);
  const yearOptions = Array.from({ length: lastYear - firstYear + 1 }, (_, index) => {
    const label = String(lastYear - index);
    return { label, value: label };
  });
  const [focusedMonth, setFocusedMonth] = useState(view.getMonth());
  const months = useRef<HTMLDivElement>(null);
  const monthName = new Intl.DateTimeFormat(lang === "vi" ? "vi-VN" : "en-GB", { month: "short" });

  function handleMonthKey(event: KeyboardEvent<HTMLButtonElement>, index: number, day: string) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onPick(day);
      return;
    }
    const offset = monthKeys[event.key];
    if (offset === undefined && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? 11 : Math.min(11, Math.max(0, index + offset));
    months.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
  }

  return (
    <div className="pw-month-picker">
      <div className="pw-month-picker__years">
        <Button size="sm" variant="ghost" iconOnly icon="chevron-left" aria-label="Previous year" onClick={() => onYear(year - 1)} />
        <Select label="Year" value={String(year)} options={yearOptions} onChange={(event) => onYear(Number(event.target.value))} />
        <Button size="sm" variant="ghost" iconOnly icon="chevron-right" aria-label="Next year" onClick={() => onYear(year + 1)} />
      </div>
      <div className="pw-month-picker__months" role="group" aria-label={`Months in ${year}`} ref={months}>
        {Array.from({ length: 12 }, (_, index) => {
          const date = new Date(year, index, 1);
          const day = toISO(date);
          const month = day.slice(0, 7);
          const selected = value?.slice(0, 7) === month;
          return (
            <button key={index} type="button" tabIndex={index === focusedMonth ? 0 : -1}
              data-month-focus={index === focusedMonth ? "" : undefined}
              className={cx("pw-mini__day", selected && "is-selected", month === thisMonth && "is-today")}
              aria-pressed={selected} aria-label={monthLabel(date, lang)}
              onFocus={() => setFocusedMonth(index)} onKeyDown={(event) => handleMonthKey(event, index, day)}
              onClick={() => onPick(day)}>
              {monthName.format(date)}
            </button>
          );
        })}
      </div>
      <Button size="sm" variant="ghost" onClick={() => onPick(`${thisMonth}-01`)}>This month</Button>
    </div>
  );
}

export function DatePicker({
  label, value, onChange, min, max, hint, error,
  today = toISO(new Date()), lang = "en", placeholder = "dd/mm/yyyy", disabled, id, className, precision = "day",
}: DatePickerProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const popupId = `${fieldId}-calendar`;
  const [open, setOpen] = useState(false);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [view, setView] = useState(() => {
    const base = parseISO(value || today);
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const isMonth = precision !== "day";
  useOutsideClick(rootRef, open, () => setOpen(false), popupRef);

  useLayoutEffect(() => {
    if (!open) return;
    function reposition() {
      const trigger = triggerRef.current;
      const popup = popupRef.current;
      if (!trigger || !popup) return;
      const anchor = trigger.getBoundingClientRect();
      const edge = 8;
      const width = popup.offsetWidth || 306;
      const height = popup.offsetHeight || 320;
      const below = anchor.bottom + edge;
      const above = anchor.top - edge - height;
      const top = below + height > window.innerHeight - edge && above >= edge ? above
        : Math.max(edge, Math.min(below, window.innerHeight - height - edge));
      popup.style.top = `${top}px`;
      popup.style.left = `${Math.max(edge, Math.min(anchor.left, window.innerWidth - width - edge))}px`;
    }
    function onScroll(event: Event) {
      if (!(event.target instanceof Node) || !popupRef.current?.contains(event.target)) reposition();
    }
    reposition();
    const firstDay = popupRef.current?.querySelector<HTMLButtonElement>(
      '[data-month-focus], [aria-pressed="true"]:not(:disabled), [data-month-confirm]',
    ) ?? popupRef.current?.querySelector<HTMLButtonElement>(".pw-mini__day:not(:disabled)");
    firstDay?.focus({ preventScroll: true });
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  function closeAndFocus() {
    setOpen(false);
    triggerRef.current?.focus();
  }
  function pick(iso: string) {
    onChange?.(iso);
    closeAndFocus();
  }
  function toggle() {
    if (open) { setOpen(false); return; }
    const base = parseISO(value || today);
    setView(new Date(base.getFullYear(), base.getMonth(), 1));
    // Keep the popup inside the modal's focus boundary, outside its scrolling body.
    setPortalTarget(rootRef.current?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? document.body);
    setOpen(true);
  }
  return <FieldShell id={fieldId} label={label} hint={hint} error={error} className={className}>
    <div className="pw-dp" ref={rootRef} onKeyDown={(event) => {
      if (event.key === "Escape" && open) {
        event.stopPropagation();
        closeAndFocus();
      }
    }}>
      <button ref={triggerRef} id={fieldId} type="button" disabled={disabled}
        className={cx("pw-input pw-dp__btn", error && "pw-input--error", !value && "is-empty")}
        aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popupId : undefined}
        aria-describedby={error || hint ? `${fieldId}-msg` : undefined} onClick={toggle}>
        <Icon name="calendar" size={20} /><span>{value ? (isMonth ? monthLabel(parseISO(value), lang) : formatDMY(parseISO(value))) : placeholder}</span>
      </button>
      {open && portalTarget && createPortal(
        <div ref={popupRef} id={popupId} className="pw-dp__pop" role="dialog" aria-label={isMonth ? "Choose month" : "Choose date"}>
          {precision === "month-grid" ? (
            <MonthYearPicker view={view} value={value} today={today} lang={lang}
              onYear={(year) => setView(new Date(year, view.getMonth(), 1))} onPick={pick} />
          ) : (
            <MiniMonth view={view} onView={setView} value={value} min={min} max={max} today={today} lang={lang} selectMonth={isMonth} onPick={pick} />
          )}
        </div>, portalTarget,
      )}
    </div>
  </FieldShell>;
}
