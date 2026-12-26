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

const RECORD_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Record ids in the path mean nothing to the reader, so they are left out. */
function toBreadcrumb(pathname: string): string {
  return pathname
    .split("/")
    .filter((segment) => segment && !RECORD_ID.test(segment))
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
        <Button
          variant="ghost"
          iconOnly
          icon={theme === "dark" ? "sun" : "moon"}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          onClick={toggleTheme}
        />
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
