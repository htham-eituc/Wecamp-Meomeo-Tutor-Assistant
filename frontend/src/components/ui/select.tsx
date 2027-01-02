import { useId, type ReactNode, type SelectHTMLAttributes } from "react";

import { cx } from "../../lib/cx";
import { FieldShell } from "./field-shell";
import { Icon } from "./icon";

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  label?: string;
  labelAction?: ReactNode;
  hint?: string;
  error?: string;
  options?: { value: string; label: string }[];
};

export function Select({
  label,
  labelAction,
  hint,
  error,
  options = [],
  className,
  id,
  children,
  ...rest
}: SelectProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;

  return (
    <FieldShell
      id={fieldId}
      label={label}
      labelAction={labelAction}
      hint={hint}
      error={error}
      className={className}
    >
      <div className="pw-input-wrap">
        <select
          id={fieldId}
          className={cx("pw-input", "pw-select", error && "pw-input--error")}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error || hint ? `${fieldId}-msg` : undefined}
          {...rest}
        >
          {children ??
            options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
        </select>
        <Icon name="chevron-down" size={20} className="pw-select__chev" />
      </div>
    </FieldShell>
  );
}
