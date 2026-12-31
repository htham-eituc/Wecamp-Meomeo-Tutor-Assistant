import { Notifications } from "./notifications";
import { GlobalSearch } from "./global-search";
import { useContext, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../../auth/auth-context";
import { useTheme } from "../../hooks/use-theme";
import { Avatar } from "../ui/avatar";
import { Button } from "../ui/button";
import { Menu } from "../ui/menu";
import { BreadcrumbContext } from "./breadcrumb-context";

type HeaderProps = {
  onMenuClick?: () => void;
  userName?: string;
};

const ROUTE_LABELS: Record<string, string> = {
  "tutor/dashboard": "Dashboard",
  "tutor/classes": "Classes",
  "tutor/students": "Students",
  "tutor/calendar": "Calendar",
  "tutor/attendance": "Attendance",
  "tutor/tuition": "Tuition",
  "tutor/messages": "Messages",
  "tutor/profile": "Manage profile",
  "tutor/settings": "Settings / Privacy",
  "student/schedule": "Schedule",
  "student/classes": "Classes",
  "student/balance": "My Tuition",
  "student/messages": "Messages",
  "student/profile": "Manage profile",
  "student/settings": "Settings / Privacy",
};

function toBreadcrumb(pathname: string, pageName?: string): string {
  const segments = pathname.split("/").filter(Boolean);
  if (!segments.length) return "";

  const area = segments[0];
  const isClassDetail = segments[1] === "classes" && segments.length > 2;
  const areaLabel = area.charAt(0).toUpperCase() + area.slice(1);
  const route = segments.slice(0, 2).join("/");
  const pageLabel = ROUTE_LABELS[route] ?? (segments[1] ? segments[1].charAt(0).toUpperCase() + segments[1].slice(1) : "");
  const labels = [areaLabel, pageLabel];
  if (isClassDetail && pageName) labels.push(pageName);
  return labels.filter(Boolean).join(" / ");
}

export function Header({ onMenuClick, userName = "Tutor" }: HeaderProps) {
  const { profile, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { pathname } = useLocation();
  const breadcrumb = useContext(BreadcrumbContext);
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  // Both roles share this header; account pages live under the area in view.
  const area = pathname.startsWith("/student") ? "student" : "tutor";
  const name = profile?.fullName ?? userName;

  function handleSignOut() {
    setBusy(true);
    setError("");
    void signOut().catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  }

  return (
    <header className="layout-header">
      {onMenuClick && (
        <Button
          className="layout-header__menu"
          variant="ghost"
          iconOnly
          icon="menu"
          aria-label="Open navigation"
          onClick={onMenuClick}
        />
      )}
      <span className="layout-header__title">{toBreadcrumb(pathname, breadcrumb?.pageLabel)}</span>
      <div className="layout-header__actions">
        {profile?.role === "TUTOR" && <GlobalSearch key={profile.id} />}
        <Button
          variant="ghost"
          iconOnly
          icon={theme === "dark" ? "sun" : "moon"}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          onClick={toggleTheme}
        />
        {profile && <Notifications key={profile.id} />}
        {error && <span role="alert">{error}</span>}
        <Menu
          className="layout-header__account"
          items={[
            { label: "Manage profile", icon: "edit", onSelect: () => void navigate(`/${area}/profile`) },
            { label: "Settings / Privacy", icon: "settings", onSelect: () => void navigate(`/${area}/settings`) },
            { divider: true },
            {
              label: busy ? "Signing out…" : "Sign out",
              icon: "x-circle",
              tone: "danger",
              disabled: busy,
              onSelect: handleSignOut,
            },
          ]}
          trigger={({ open, toggle, id }) => (
            <button
              type="button"
              className="layout-header__account-button"
              aria-label={`Account menu for ${name}`}
              aria-haspopup="menu"
              aria-expanded={open}
              aria-controls={id}
              onClick={toggle}
            >
              <Avatar avatarPath={profile?.avatarPath} name={name} size="md" />
            </button>
          )}
        />
      </div>
    </header>
  );
}
