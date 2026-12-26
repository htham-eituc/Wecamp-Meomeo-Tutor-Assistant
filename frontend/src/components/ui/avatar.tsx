import { useState } from "react";

import { cx } from "../../lib/cx";

type AvatarProps = {
  name: string;
  /** Profile picture. Initials are shown when it is missing or fails to load. */
  src?: string | null;
  srcSet?: string;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = parts[0] ? Array.from(parts[0])[0] : "?";
  const last = parts.length > 1 ? Array.from(parts[parts.length - 1])[0] : "";
  return `${first}${last}`.toUpperCase();
}

export function Avatar({ name, src, srcSet, size = "md", className }: AvatarProps) {
  const [broken, setBroken] = useState(false);
  const picture = src && !broken ? src : null;
  return (
    <span
      className={cx("pw-avatar", `pw-avatar--${size}`, className)}
      role="img"
      aria-label={name}
    >
      {picture
        ? <img className="pw-avatar__img" src={picture} srcSet={srcSet} sizes={`${({ sm: 28, md: 36, lg: 48, xl: 96 })[size]}px`} alt="" decoding="async" onError={() => setBroken(true)} />
        : initials(name)}
    </span>
  );
}
