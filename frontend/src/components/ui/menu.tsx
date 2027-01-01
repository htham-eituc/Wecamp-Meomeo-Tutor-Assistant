import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { cx } from "../../lib/cx";
import { Button } from "./button";
import { Icon, type IconName } from "./icon";

export type MenuItem = {
  label?: string;
  icon?: IconName;
  tone?: "danger";
  disabled?: boolean;
  onSelect?: () => void;
  divider?: boolean;
};

type MenuProps = {
  items: MenuItem[];
  label?: string;
  align?: "end" | "start";
  trigger?: (state: { open: boolean; toggle: () => void; id: string }) => ReactNode;
  className?: string;
  portal?: boolean;
};

export function Menu({ items, label = "Actions", align = "end", trigger, className, portal = false }: MenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return undefined;
    function handleMouseDown(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node) && !listRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !portal) return;
    const anchor = rootRef.current;
    const list = listRef.current;
    if (!anchor || !list) return;
    function position() {
      if (!anchor || !list) return;
      const bounds = anchor.getBoundingClientRect();
      const edge = 8;
      const x = align === "start" ? bounds.left : bounds.right - list.offsetWidth;
      const fitsBelow = bounds.bottom + list.offsetHeight + edge <= window.innerHeight;
      const y = fitsBelow ? bounds.bottom + 4 : bounds.top - list.offsetHeight - 4;
      list.style.left = `${Math.max(edge, Math.min(x, window.innerWidth - list.offsetWidth - edge))}px`;
      list.style.top = `${Math.max(edge, y)}px`;
    }
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open, portal, align]);

  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>("button:not([disabled])")?.focus();
  }, [open]);

  function move(event: KeyboardEvent, direction: number) {
    const buttons = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [],
    );
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    buttons[(index + direction + buttons.length) % buttons.length].focus();
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      setOpen(false);
      rootRef.current?.querySelector<HTMLElement>("button")?.focus();
    } else if (event.key === "ArrowDown") move(event, 1);
    else if (event.key === "ArrowUp") move(event, -1);
  }

  const toggle = () => setOpen((current) => !current);
  const list = open && (
    <ul id={id} role="menu" ref={listRef}
      className={cx("pw-menu__list", align === "start" && "pw-menu__list--start", portal && "pw-menu__list--floating")}>
      {items.map((item, index) => item.divider
        ? <li key={`divider-${index}`} role="separator" className="pw-menu__sep" />
        : (
          <li key={item.label ?? index} role="none">
            <button type="button" role="menuitem" disabled={item.disabled}
              className={cx("pw-menu__item", item.tone === "danger" && "pw-menu__item--danger")}
              onClick={() => {
                rootRef.current?.querySelector<HTMLElement>("button")?.focus();
                setOpen(false);
                item.onSelect?.();
              }}>
              {item.icon && <Icon name={item.icon} size={18} />}
              <span>{item.label}</span>
            </button>
          </li>
        ))}
    </ul>
  );

  return (
    <div
      className={cx("pw-menu", className)}
      ref={rootRef}
      onKeyDown={open ? handleKeyDown : undefined}
    >
      {trigger ? (
        trigger({ open, toggle, id })
      ) : (
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          icon="more"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={id}
          onClick={toggle}
        />
      )}
      {list && (portal ? createPortal(list, document.body) : list)}
    </div>
  );
}
