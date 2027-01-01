import type { ButtonHTMLAttributes } from "react";

import { cx } from "../../lib/cx";
import type { SessionStatus } from "./calendar-types";
import { Icon, type IconName } from "./icon";

const SESSION_ICON: Record<SessionStatus, IconName | null> = {
  scheduled: "clock",
  completed: "check",
  present: "check",
  absent: "x",
  "no-show": "minus",
  makeup: "repeat",
  cancelled: "x",
  pending: "clock",
};

const SESSION_LABEL: Record<SessionStatus, string> = {
  scheduled: "Scheduled",
  completed: "Completed",
  present: "Present",
  absent: "Absent",
  "no-show": "No-show",
  makeup: "Make-up session",
  cancelled: "Cancelled",
  pending: "Awaiting approval",
};

type SessionBlockProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  student: string;
  time: string;
  status?: SessionStatus;
  subject?: string;
  note?: string;
  hasAbsences?: boolean;
  selected?: boolean;
  compact?: boolean;
  conflict?: boolean;
};

export function SessionBlock({
  student,
  time,
  status = "scheduled",
  subject,
  note,
  hasAbsences,
  selected,
  compact,
  conflict,
  className,
  ...rest
}: SessionBlockProps) {
  const icon = SESSION_ICON[status];
  const [start, end] = time.split(" – ");

  return (
    <button
      type="button"
      className={cx(
        "pw-session",
        `pw-session--${status}`,
        compact && "pw-session--compact",
        conflict && "pw-session--conflict",
        hasAbsences && "pw-session--has-absences",
        selected && "is-selected",
        className,
      )}
      aria-pressed={selected ? "true" : undefined}
      aria-label={`${student}, ${time}, ${SESSION_LABEL[status]}${hasAbsences ? ", has student absences" : ""}${note ? `, ${note}` : ""}${conflict ? ", overlaps another session" : ""}`}
      {...rest}
    >
      <span className="pw-session__time pw-num">
        {icon && <Icon name={icon} size={14} />}
        <span>{start}{end && <span className="pw-session__end"> – {end}</span>}</span>
        {conflict && (
          <span className="pw-session__conflict">
            <Icon name="alert" size={14} />
            <span>Overlap</span>
          </span>
        )}
      </span>
      <span className="pw-session__name">{student}</span>
      {subject && <span className="pw-session__sub">{subject}</span>}
      {note && <span className="pw-session__sub">{note}</span>}
    </button>
  );
}
