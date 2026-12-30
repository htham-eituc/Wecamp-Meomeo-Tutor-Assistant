import { useState } from "react";

import { Avatar, Button, TextField } from "../../components/ui";
import { findMatch } from "./search";
import type { SelectableStudent } from "./types";

type Props = {
  students: SelectableStudent[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  label: string;
};

/** A search field, removable chips for the chosen students, and a checkable list. Students only. */
export function StudentPicker({ students, selectedIds, onToggle, label }: Props) {
  const [query, setQuery] = useState("");
  const visible = query.trim() === "" ? students : students.filter((student) => findMatch(student.name, query));
  const chosen = students.filter((student) => selectedIds.includes(student.id));

  return (
    <div className="msg-picker">
      <TextField
        label={label}
        type="search"
        icon="search"
        placeholder="Search students"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {chosen.length > 0 && (
        <ul className="msg-chips" aria-label="Selected students">
          {chosen.map((student) => (
            <li key={student.id}>
              <span className="msg-chip-pill">
                <span>{student.name}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  icon="x"
                  aria-label={`Remove ${student.name}`}
                  onClick={() => onToggle(student.id)}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
      {visible.length === 0 ? (
        <p className="msg-hint">No students match "{query.trim()}".</p>
      ) : (
        <ul className="msg-picker__list" aria-label="Students">
          {visible.map((student) => (
            <li key={student.id}>
              <label className={`msg-picker__row${student.linked ? "" : " msg-picker__row--off"}`}>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(student.id)}
                  disabled={!student.linked}
                  onChange={() => onToggle(student.id)}
                />
                <Avatar name={student.name} size="sm" />
                <span className="msg-picker__name">{student.name}</span>
                {!student.linked && <span className="msg-picker__note">Not linked yet</span>}
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
