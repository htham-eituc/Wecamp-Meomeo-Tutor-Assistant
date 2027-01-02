import { useId, useState, type InputHTMLAttributes } from "react";

import { cx } from "../../lib/cx";
import { FieldShell } from "./field-shell";
import { Icon, type IconName } from "./icon";

type TextFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "size"> & {
  label?: string;
  hint?: string;
  error?: string;
  success?: string;
  icon?: IconName;
  multiline?: boolean;
  suffix?: string;
};

export function TextField({
  label,
  hint,
  error,
  success,
  icon,
  multiline,
  suffix,
  className,
  id,
  type,
  ...rest
}: TextFieldProps) {
  const autoId = useId();
  const [showPassword, setShowPassword] = useState(false);
  const isPassword = type === "password" && !multiline;
  const fieldId = id ?? autoId;
  const state = error ? "error" : success ? "success" : "";
  const describedBy = error || success || hint ? `${fieldId}-msg` : undefined;
  const inputClass = cx(
    "pw-input",
    isPassword && "pw-input--password",
    icon && "pw-input--icon",
    multiline && "pw-input--multi",
    state && `pw-input--${state}`,
  );

  return (
    <FieldShell
      id={fieldId}
      label={label}
      hint={hint}
      error={error}
      success={success}
      className={className}
    >
      <div className="pw-input-wrap">
        {icon && !multiline && (
          <Icon name={icon} size={20} className="pw-input-wrap__icon" />
        )}
        {multiline ? (
          <textarea
            id={fieldId}
            rows={3}
            className={inputClass}
            aria-invalid={error ? "true" : undefined}
            aria-describedby={describedBy}
            {...(rest as unknown as React.TextareaHTMLAttributes<HTMLTextAreaElement>)}
          />
        ) : (
          <input
            id={fieldId}
            className={inputClass}
            aria-invalid={error ? "true" : undefined}
            aria-describedby={describedBy}
            {...rest}
            type={isPassword && showPassword ? "text" : type}
          />
        )}
        {isPassword && <button
          className="pw-password-toggle"
          type="button"
          aria-label={`${showPassword ? "Hide" : "Show"} ${label?.toLowerCase() ?? "password"}`}
          aria-controls={fieldId}
          aria-pressed={showPassword}
          disabled={rest.disabled}
          onClick={() => setShowPassword((shown) => !shown)}
        ><Icon name={showPassword ? "eye-off" : "eye"} size={20} /></button>}
        {!isPassword && !multiline && suffix && <span className="pw-input-wrap__suffix" aria-hidden="true">{suffix}</span>}
      </div>
    </FieldShell>
  );
}
