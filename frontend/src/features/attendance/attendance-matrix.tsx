import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { Avatar, Button, SegmentedControl, Select } from "../../components/ui";
import { EmptyState } from "../../components/common/empty-state";
import { parseISO } from "../../lib/date";
import { matrix, period, type View, type Cell } from "./matrix";
import type { Lesson } from "./rules";
import type { ClassOption } from "./service";

const labels: Record<Cell, string> = {
  Present: "present",
  Absent: "absent",
  "No-show": "no-show",
  Pending: "pending",
  Upcoming: "upcoming",
  Canceled: "canceled",
  "N/A": "na",
};
const dayLabel = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });
const SKELETON_COLUMNS = [0, 1, 2];
const SKELETON_ROWS = [0, 1, 2];
type Props = {
  classes: ClassOption[];
  lessons: Lesson[];
  loading: boolean;
  now: Date;
  today: string;
  date: string;
  classId: string;
  view: View;
  change: (values: Record<string, string>) => void;
  restore?: { lessonId: string; studentId?: string };
};
// Arrow keys move through occurrences and students, skipping N/A cells.
function navigateCells(event: KeyboardEvent<HTMLTableElement>) {
  const directions: Record<string, [number, number]> = {
    ArrowLeft: [0, -1],
    ArrowRight: [0, 1],
    ArrowUp: [-1, 0],
    ArrowDown: [1, 0],
  };
  const move = directions[event.key];
  if (
    !move ||
    event.altKey ||
    event.metaKey ||
    event.ctrlKey ||
    !(event.target instanceof HTMLButtonElement)
  )
    return;
  const cell = event.target.closest("td, th");
  if (!(cell instanceof HTMLTableCellElement) || !(cell.parentElement instanceof HTMLTableRowElement))
    return;
  event.preventDefault();
  const [dy, dx] = move;
  const rows = event.currentTarget.rows;
  let y = cell.parentElement.rowIndex + dy;
  let x = cell.cellIndex + dx;
  while (rows[y]?.cells[x]) {
    const next = rows[y].cells[x].querySelector("button");
    if (next) {
      next.focus();
      return;
    }
    y += dy;
    x += dx;
  }
}
export function AttendanceMatrix({
  classes,
  lessons,
  loading,
  now,
  today,
  date,
  classId,
  view,
  change,
  restore,
}: Props) {
  const range = period(date, view);
  const { columns, students } = matrix(lessons, classId, range, now);
  const target = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    target.current?.focus();
    target.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [restore, loading]);
  const selected = classes.find((c) => c.id === classId);
  function open(lessonId: string, studentId = "") {
    change({ classId, date, view, lessonId, studentId });
  }
  return (
    <>
      <div className="att-tools">
        <Select aria-label="Class" value={classId} disabled={!classes.length} onChange={(e) => change({ classId: e.target.value })}>
          {classes.length ? classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {classes.some((other) => other.id !== c.id && other.name === c.name) ? " · " + c.id : ""}
            </option>
          )) : <option value="">{loading ? "Loading classes…" : "No classes available"}</option>}
        </Select>
        <SegmentedControl
          aria-label="View"
          value={view}
          options={[
            { value: "week", label: "Week" },
            { value: "month", label: "Month" },
          ]}
          onChange={(view) => change({ view })}
        />
        <div className="att-period">
          <Button
            variant="ghost"
            icon="chevron-left"
            iconOnly
            aria-label="Previous period"
            onClick={() => change({ date: range.previous })}
          />
          <strong aria-live="polite">{range.label}</strong>
          <Button
            variant="ghost"
            icon="chevron-right"
            iconOnly
            aria-label="Next period"
            onClick={() => change({ date: range.next })}
          />
          <Button variant="secondary" onClick={() => change({ date: today })}>
            Today
          </Button>
        </div>
      </div>
      {(loading || columns.length > 0) && (
        <div className="att-legend">
          {Object.entries(labels).map(([text, status]) => (
            <span key={text}>
              <i data-state={status} />
              {text === "N/A" ? "N/A · Not applicable" : text}
            </span>
          ))}
        </div>
      )}
      {loading ? (
        <>
          <p role="status">Loading attendance…</p>
          <div className="att-scroll" role="region" aria-label="Attendance matrix" aria-busy="true">
            <table aria-label="Attendance matrix loading">
              <thead>
                <tr>
                  <th scope="col">Students</th>
                  {SKELETON_COLUMNS.map((column) => (
                    <th key={column} scope="col"><span className="att-skeleton" aria-hidden="true" /></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {SKELETON_ROWS.map((row) => (
                  <tr key={row}>
                    <th scope="row"><span className="att-skeleton att-skeleton--student" aria-hidden="true" /></th>
                    {SKELETON_COLUMNS.map((column) => (
                      <td key={column}><span className="att-skeleton" aria-hidden="true" /></td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Marked</th>
                  {SKELETON_COLUMNS.map((column) => (
                    <td key={column}><span className="att-skeleton" aria-hidden="true" /></td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      ) : !selected ? (
        <EmptyState title="No classes available" />
      ) : !columns.length ? (
        <EmptyState title={"No lessons this " + view} body={selected.name + " · " + range.label} />
      ) : (
        <>
          <div
            className="att-scroll"
            key={classId + view + range.start}
            role="region"
            aria-label="Attendance matrix"
            aria-busy="false"
            tabIndex={0}
          >
            <table onKeyDown={navigateCells} aria-label={selected.name + " · " + range.label}>
              <thead>
                <tr>
                  <th scope="col">
                    Students <small>{students.length} total</small>
                  </th>
                  {columns.map(({ lesson: l, marked, blocked }) => {
                    const dateText = dayLabel.format(parseISO(l.date));
                    const action =
                      blocked || !l.roster.length || l.status === "Completed"
                        ? "View"
                        : marked
                          ? "Continue"
                          : "Mark";
                    return (
                      <th key={l.id} scope="col">
                        <button
                          ref={restore?.lessonId === l.id && !restore.studentId ? target : undefined}
                          onClick={() => open(l.id)}
                          aria-label={
                            action +
                            " · " +
                            l.name +
                            " · " +
                            dateText +
                            " " +
                            l.time +
                            " · " +
                            (blocked ?? l.status)
                          }
                        >
                          <strong>{dateText}</strong>
                          <span>{l.time}</span>
                          <small>
                            {blocked ??
                              (l.roster.length
                                ? l.status
                                : l.kind === "Flexible Private"
                                  ? "No booking"
                                  : "Empty roster")}
                          </small>
                          <span className="att-link">{action} ›</span>
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {students.map(({ studentId, name }) => (
                  <tr key={studentId}>
                    <th scope="row">
                      <div>
                        <Avatar name={name} size="sm" />
                        {name}
                      </div>
                    </th>
                    {columns.map(({ lesson: l, cell }) => {
                      const text = cell(studentId);
                      return (
                        <td key={l.id} data-state={labels[text]}>
                          {text === "N/A" ? (
                            text
                          ) : (
                            <button
                              ref={
                                restore?.lessonId === l.id && restore.studentId === studentId
                                  ? target
                                  : undefined
                              }
                              onClick={() => open(l.id, studentId)}
                              aria-label={name + " · " + l.date + " " + l.time + " · " + text}
                            >
                              {text}
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Marked</th>
                  {columns.map(({ lesson: l, marked, blocked }) => (
                    <td key={l.id}>
                      {blocked || !l.roster.length ? "—" : marked + " of " + l.roster.length}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
          {!students.length && (
            <EmptyState
              title="No eligible students"
              body="These lessons have no participants for this period."
            />
          )}
        </>
      )}
    </>
  );
}
