import { Notifications } from "./notifications";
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
      <div className="layout-header__actions">
        {profile?.role === "TUTOR" && <GlobalSearch key={profile.id} />}
        {profile && <Notifications key={profile.id} />}
        {error && <span role="alert">{error}</span>}
        <Menu
          className="layout-header__account"
          items={[
            {
              label: theme === "dark" ? "Light mode" : "Dark mode",
              icon: theme === "dark" ? "sun" : "moon",
              onSelect: toggleTheme,
            },
            { label: "Settings", icon: "settings", onSelect: () => void navigate(`/${area}/settings`) },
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
