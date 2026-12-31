import { useId } from "react";

import { cx } from "../../lib/cx";
import { Icon, type IconName } from "./icon";

type RadioGroupProps = {
  legend?: string;
  options: { value: string; label: string; hint?: string; disabled?: boolean; icon?: IconName }[];
  required?: boolean;
  disabled?: boolean;
  value?: string;
  onChange?: (value: string) => void;
  inline?: boolean;
  error?: string;
  name?: string;
  className?: string;
  indicator?: "radio" | "check";
};

export function RadioGroup({
  legend,
  options,
  value,
  onChange,
  inline,
  error,
  name,
  className,
  required,
  disabled,
  indicator = "radio",
}: RadioGroupProps) {
  const autoName = useId();
  const groupName = name ?? autoName;

  return (
    <fieldset className={cx("pw-fieldset", className)}>
      {legend && <legend className="pw-visually-hidden">{legend}</legend>}
      <div className="pw-radio-group">
      {legend && <span className="pw-label" aria-hidden="true">{legend}</span>}
      <div className={cx("pw-radios", inline && "pw-radios--inline")}>
        {options.map((option) => (
          <label
            key={option.value}
            className={cx("pw-check pw-check--radio", (disabled || option.disabled) && "is-disabled")}
          >
            <input
              type="radio"
              className="pw-check__input"
              name={groupName}
              value={option.value}
              checked={value === option.value}
              disabled={disabled || option.disabled}
              required={required}
              onChange={() => onChange?.(option.value)}
            />
            <span className="pw-check__box" aria-hidden="true">
              {indicator === "check" && <Icon name="check" size={14} />}
            </span>
            <span className="pw-check__text">
              {option.icon && <Icon name={option.icon} size={28} className="pw-radio-option-icon" />}
              <span className="pw-check__label">{option.label}</span>
              {option.hint && <span className="pw-check__hint">{option.hint}</span>}
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p className="pw-field__msg pw-field__msg--error">
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </p>
      )}
      </div>
    </fieldset>
  );
}
