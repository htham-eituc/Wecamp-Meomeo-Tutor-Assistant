import { fuzzySearch } from "@wecamp/search";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Button, TextField } from "../../components/ui";

type Option = { value: string; label: string; detail?: string; phone?: string | null; kind?: "outside" | "disclosure" | "search" };

export function BillingPicker({
  label, hint, error, placeholder, options, outside = [], value, searchValue, disabled, onSelect, onSearch,
}: {
  label: string; hint?: string; error?: string; options: Option[]; outside?: Option[]; value: string; disabled?: boolean;
  placeholder?: string; searchValue?: string; onSelect: (value: string) => void; onSearch?: (value: string) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const [showOutside, setShowOutside] = useState(false);
  const expanded = open && !disabled;
  const selected = options.find((option) => option.value === value);
  const selectionLabel = selected?.value === "" && placeholder ? "" : selected?.label ?? "";
  const all = options.find((option) => option.value === "");
  const search = query?.trim() ?? "";
  const match = (items: Option[]) => search
    ? fuzzySearch(items, search, (option) => [option.label, option.detail], (option) => [option.phone]) : items;
  const matches = match(options.filter((option) => option !== all));
  const excluded = match(outside);
  const disclosure: Option[] = !search && outside.length ? [{
    value: "outside-period", kind: "disclosure",
    label: `${showOutside ? "Hide" : "View"} ${outside.length} ${outside.length === 1 ? "student" : "students"} outside this period`,
  }] : [];
  const textSearch: Option[] = onSearch && search ? [{ value: search, label: `Search for ${search}`, kind: "search" }] : [];
  const visible = [...(all ? [all] : []), ...matches, ...disclosure,
    ...(search || showOutside ? excluded.map((option): Option => ({ ...option, kind: "outside" })) : []), ...textSearch];
  const visibleCount = visible.length;
  const optionId = (index: number) => `${id}-option-${index}`;
  const canClear = Boolean(onSearch && (value || searchValue));

  useLayoutEffect(() => {
    const field = root.current;
    const popup = panel.current;
    if (!expanded || !field || !popup) return;
    const scrollBody = field.closest(".pw-dialog__body");
    const viewport = window.visualViewport;

    const input = field.querySelector("input");
    if (!input) return;

    const reposition = (event?: Event) => {
      if (event?.target instanceof Node && popup.contains(event.target)) return;
      const anchor = field.getBoundingClientRect();
      const inputRect = input.getBoundingClientRect();
      const clip = scrollBody?.getBoundingClientRect();
      popup.style.visibility = clip?.height && (inputRect.bottom <= clip.top || inputRect.top >= clip.bottom) ? "hidden" : "";

      const gap = 4;
      const edge = 8;
      const viewportTop = (viewport?.offsetTop ?? 0) + edge;
      const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight) - edge * 2;
      const below = viewportBottom - anchor.bottom - gap;
      const above = anchor.top - viewportTop - gap;
      popup.style.width = `${anchor.width}px`;
      popup.style.left = `${anchor.left}px`;
      popup.style.removeProperty("--billing-picker-space");
      const openAbove = popup.offsetHeight > below && above > below;
      popup.style.setProperty("--billing-picker-space", `${Math.max(0, openAbove ? above : below)}px`);
      popup.style.top = `${openAbove ? anchor.top - gap - popup.offsetHeight : anchor.bottom + gap}px`;
    };

    reposition();
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    viewport?.addEventListener("resize", reposition);
    viewport?.addEventListener("scroll", reposition);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
      viewport?.removeEventListener("resize", reposition);
      viewport?.removeEventListener("scroll", reposition);
    };
  }, [expanded, portalTarget, query, visibleCount]);

  function show() {
    // Keep the list inside the modal and outside its scrolling body.
    setPortalTarget(root.current?.closest<HTMLElement>('[role="dialog"]') ?? document.body);
    setOpen(true);
  }

  function close() {
    setOpen(false);
    setQuery(null);
    setActive(-1);
    setShowOutside(false);
  }

  function select(option: Option) {
    if (option.kind === "outside") return;
    if (option.kind === "disclosure") {
      setShowOutside((shown) => !shown);
      return;
    }
    if (option.kind === "search") onSearch?.(option.value);
    else onSelect(option.value);
    close();
  }

  function handleKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      show();
      if (!visible.length) return;
      const next = event.key === "ArrowDown" ? (active + 1) % visible.length : active <= 0 ? visible.length - 1 : active - 1;
      setActive(next);
      requestAnimationFrame(() => document.getElementById(optionId(next))?.scrollIntoView?.({ block: "nearest" }));
    } else if (event.key === "Enter" && expanded) {
      event.preventDefault();
      if (visible[active]) select(visible[active]);
    } else if (event.key === "Escape" && expanded) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  return <div className={canClear ? "billing-picker billing-picker--clearable" : "billing-picker"} ref={root}>
    <TextField label={label} hint={hint} error={error} placeholder={placeholder ?? `Search ${label.toLowerCase()}…`} icon="search"
      role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={expanded}
      aria-controls={expanded ? id : undefined} aria-activedescendant={expanded && visible[active] ? optionId(active) : undefined}
      disabled={disabled} value={query ?? searchValue ?? selectionLabel}
      onFocus={(event) => event.currentTarget.select()}
      onClick={(event) => { if (!expanded) event.currentTarget.select(); show(); }}
      onBlur={close} onKeyDown={handleKeys} onChange={(event) => {
        event.stopPropagation();
        const text = event.target.value;
        setQuery(text);
        show();
        setActive(text.trim() && all ? 1 : 0);
      }} />
    {canClear && <Button className="billing-picker__clear" size="sm" variant="ghost" icon="x" iconOnly
      aria-label={`Clear ${label.toLowerCase()} filter`} disabled={disabled} onClick={() => {
        select({ value: "", label: "" });
        root.current?.querySelector("input")?.focus();
      }} />}
    {expanded && portalTarget && createPortal(<div className="billing-picker__panel" ref={panel}>
      <ul id={id} role="listbox" aria-label={`${label} options`} className="class-student-picker__results">
        {visible.map((option, index) => {
          const isSelected = option.kind === "search" ? option.value === searchValue : !searchValue && option.value === value;
          return (
            <li key={`${option.kind ?? "choice"}-${option.value}`} id={optionId(index)} role="option"
              aria-selected={isSelected} aria-disabled={option.kind === "outside" || undefined}
              data-highlighted={active === index || (active < 0 && !search && isSelected)}
              className="class-student-picker__result"
              onMouseDown={(event) => event.preventDefault()} onClick={() => select(option)}>
              <span>{option.label}{option.detail && <small>{option.detail}</small>}</span>
            </li>
          );
        })}
      </ul>
      {!matches.length && !textSearch.length && (search ? !excluded.length : !outside.length) &&
        <p role="status" className="tuition-muted">No matching {label.toLowerCase()} options.</p>}
    </div>, portalTarget)}
  </div>;
}
