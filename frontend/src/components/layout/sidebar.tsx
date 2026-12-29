import { NavLink } from "react-router-dom";

import { cx } from "../../lib/cx";
import { Icon } from "../ui/icon";
import { Brand } from "./brand";
import type { NavItem } from "./nav-items";

type SidebarProps = {
  items: NavItem[];
  brandTo?: string;
  isOpen: boolean;
  onClose: () => void;
  hasUnreadMessages?: boolean;
};

export function Sidebar({
  items,
  brandTo = "/tutor/dashboard",
  isOpen,
  onClose,
  hasUnreadMessages = false,
}: SidebarProps) {
  return (
    <>
      <div
        className={cx("layout-backdrop", isOpen && "layout-backdrop--visible")}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className={cx("layout-sidebar", isOpen && "layout-sidebar--open")}>
        <nav className="pw-nav" aria-label="Main">
          <div className="pw-nav__brand">
            <Brand to={brandTo} />
          </div>
          <ul className="pw-nav__list">
            {items.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  className={({ isActive }) =>
                    cx("pw-nav__item", isActive && "is-active")
                  }
                  onClick={onClose}
                >
                  <span className="pw-nav__icon">
                    <Icon name={item.icon} size={20} />
                    {hasUnreadMessages && item.to.endsWith('/messages') && <span className="pw-nav__unread-dot" role="img" aria-label="Unread messages" />}
                  </span>
                  <span className="pw-nav__label">{item.label}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
    </>
  );
}
