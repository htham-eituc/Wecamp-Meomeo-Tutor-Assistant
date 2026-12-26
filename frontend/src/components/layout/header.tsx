import { GlobalSearch } from "./global-search";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../../auth/auth-context";
import { useTheme } from "../../hooks/use-theme";
import { Avatar } from "../ui/avatar";
import { Button } from "../ui/button";
import { Menu } from "../ui/menu";

type HeaderProps = {
  onMenuClick?: () => void;
  userName?: string;
};

function toBreadcrumb(pathname: string): string {
  return pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(" / ");
}

export function Header({ onMenuClick, userName = "Tutor" }: HeaderProps) {
  const { profile, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { pathname } = useLocation();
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
      <span className="layout-header__title">{toBreadcrumb(pathname)}</span>
      <div className="layout-header__actions">
        {profile?.role === "TUTOR" && <GlobalSearch key={profile.id} />}
        <Button
          variant="ghost"
          iconOnly
          icon={theme === "dark" ? "sun" : "moon"}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          onClick={toggleTheme}
        />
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
        <Button variant="ghost" loading={busy} onClick={handleSignOut}>Sign out</Button>
      </div>
    </header>
  );
}
