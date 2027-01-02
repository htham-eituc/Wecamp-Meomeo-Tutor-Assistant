import { fuzzySearch } from "@wecamp/search";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { TextField } from "../../components/ui";

type Option = { value: string; label: string; detail?: string; phone?: string | null };

export function BillingPicker({ label, hint, options, value, disabled, onSelect }: {
  label: string; hint?: string; options: Option[]; value: string; disabled?: boolean;
  onSelect: (value: string) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const expanded = open && !disabled;
  const selected = options.find((option) => option.value === value);
  const all = options.find((option) => option.value === "");
  const matches = query?.trim()
    ? fuzzySearch(options.filter((option) => option !== all), query, (option) => [option.label, option.detail], (option) => [option.phone])
    : options.filter((option) => option !== all);
  const visible = all ? [all, ...matches] : matches;
  const optionId = (index: number) => `${id}-option-${index}`;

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
  }, [expanded, portalTarget, query]);

  function show() {
    // Keep the list inside the modal and outside its scrolling body.
    setPortalTarget(root.current?.closest<HTMLElement>('[role="dialog"]') ?? document.body);
    setOpen(true);
  }

  function close() {
    setOpen(false);
    setQuery(null);
    setActive(-1);
  }

  function select(option: Option) {
    onSelect(option.value);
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

  return <div className="billing-picker" ref={root}>
    <TextField label={label} hint={hint} placeholder={`Search ${label.toLowerCase()}…`} icon="search"
      role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={expanded}
      aria-controls={expanded ? id : undefined} aria-activedescendant={expanded && visible[active] ? optionId(active) : undefined}
      disabled={disabled} value={query ?? selected?.label ?? ""}
      onFocus={(event) => event.currentTarget.select()}
      onClick={(event) => { if (!expanded) event.currentTarget.select(); show(); }}
      onBlur={close} onKeyDown={handleKeys} onChange={(event) => {
        event.stopPropagation();
        const text = event.target.value;
        setQuery(text);
        show();
        setActive(text.trim() && all ? 1 : 0);
      }} />
    {expanded && portalTarget && createPortal(<div className="billing-picker__panel" ref={panel}>
      <ul id={id} role="listbox" aria-label={`${label} options`} className="class-student-picker__results">
        {visible.map((option, index) => (
          <li key={option.value} id={optionId(index)} role="option" aria-selected={option.value === value}
            data-active={active === index} className="class-student-picker__result"
            onMouseDown={(event) => event.preventDefault()} onClick={() => select(option)}>
            <span>{option.label}{option.detail && <small>{option.detail}</small>}</span>
          </li>
        ))}
      </ul>
      {!matches.length && <p role="status" className="tuition-muted">No matching {label.toLowerCase()} options.</p>}
    </div>, portalTarget)}
  </div>;
}
