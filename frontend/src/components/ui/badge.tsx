import type { ReactNode } from "react";

import { cx } from "../../lib/cx";
import { Icon, type IconName } from "./icon";

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger" | "makeup";

type BadgeProps = {
  tone?: BadgeTone;
  icon?: IconName;
  className?: string;
  children: ReactNode;
};

export function Badge({ tone = "neutral", icon, className, children }: BadgeProps) {
  return (
    <span className={cx("pw-badge", `pw-badge--${tone}`, className)}>
      {icon && <Icon name={icon} size={14} />}
      <span>{children}</span>
    </span>
  );
}
