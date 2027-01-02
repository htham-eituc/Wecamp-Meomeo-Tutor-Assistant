import type { ReactNode } from "react";

import { cx } from "../../lib/cx";
import { Icon } from "./icon";

type FieldShellProps = {
  id: string;
  label?: string;
  labelAction?: ReactNode;
  hint?: string;
  error?: string;
  success?: string;
  className?: string;
  children: ReactNode;
};

export function FieldShell({
  id,
  label,
  labelAction,
  hint,
  error,
  success,
  className,
  children,
}: FieldShellProps) {
  const message = error ?? success ?? hint;
  const tone = error ? "error" : success ? "success" : "hint";
  const caption = label ? <label className="pw-label" htmlFor={id}>{label}</label> : null;

  return (
    <div className={cx("pw-field", className)}>
      {labelAction ? <div className="pw-field__label-row">{caption}{labelAction}</div> : caption}
      {children}
      {message && (
        <p id={`${id}-msg`} className={cx("pw-field__msg", `pw-field__msg--${tone}`)}>
          {tone === "error" && <Icon name="alert" size={16} />}
          {tone === "success" && <Icon name="check-circle" size={16} />}
          <span>{message}</span>
        </p>
      )}
    </div>
  );
}
