import { Notifications } from "./notifications";
import { GlobalSearch } from "./global-search";
import { useState } from "react";
import { useAuth } from "../../auth/auth-context";
import { useLocation } from "react-router-dom";

import { useTheme } from "../../hooks/use-theme";
import { Avatar } from "../ui/avatar";
import { Button } from "../ui/button";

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
  const { theme, toggleTheme } = useTheme();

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
        {profile && <Notifications key={profile.id} />}
        <Avatar name={profile?.fullName ?? userName} size="sm" />
        {error && <span role="alert">{error}</span>}
        <Button variant="ghost" loading={busy} onClick={() => {
          setBusy(true); setError("");
          void signOut().catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
        }}>Sign out</Button>
      </div>
    </header>
  );
}
