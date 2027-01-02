import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen, waitFor, within } from "./test-utils";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Attendance } from "../src/pages/tutor/attendance";
import { fixtures } from "../src/features/attendance/fixtures";
import { matrix, period } from "../src/features/attendance/matrix";
import {
  draftFor,
  handoff,
  statuses,
  type Lesson,
  type Mark,
} from "../src/features/attendance/rules";
import { mockService, billable, consumes } from "./attendance-mock";

afterEach(cleanup);
const now = new Date(2026, 5, 17, 12);
const week = period("2026-06-17", "week");
function lesson(id: string) {
  return fixtures(now).find((l) => l.id === id)!;
}
it("navigates Monday weeks and calendar months across year and leap-day boundaries", () => {
  expect(week).toMatchObject({
    start: "2026-06-15",
    end: "2026-06-21",
    next: "2026-06-22",
    previous: "2026-06-08",
  });
  expect(period("2024-02-29", "month")).toMatchObject({
    end: "2024-02-29",
    previous: "2024-01-01",
    next: "2024-03-01",
  });
  expect(period("2025-12-31", "month").next).toBe("2026-01-01");
});
it("orders distinct occurrences, deduplicates students and uses inclusive roster snapshots", () => {
  const { students, columns } = matrix(fixtures(now).reverse(), "english-b2", week, now);
  expect(students).toHaveLength(12);
  expect(columns).toHaveLength(6);
  const [mon, tue, am, pm, fri] = columns;
  expect(am.lesson.date).toBe(pm.lesson.date);
  expect(am.lesson.id).not.toBe(pm.lesson.id);
  expect(am.lesson.time < pm.lesson.time).toBe(true);
  expect(mon.cell("student-11")).toBe("N/A");
  expect(tue.cell("student-10")).not.toBe("N/A");
  expect(am.cell("student-10")).toBe("N/A");
  expect(am.cell("student-11")).toBe("Pending");
  expect(pm.cell("student-11")).toBe("Upcoming");
  expect(fri.cell("student-11")).toBe("Canceled");
  expect(am.marked).toBe(3);
  expect(am.lesson.roster).toHaveLength(11);
});
it("preserves historical attendance after enrollment edits and keeps make-up and unbooked rosters separate", () => {
  const saved = lesson("speaking");
  const previous = {
    ...saved,
    id: "former",
    date: week.start,
    roster: [{ ...saved.roster[0], id: "prior", studentId: "former-student", end: "2026-05-01" }],
  };
  const { columns, students } = matrix(
    [previous, saved, lesson("included"), lesson("unbooked")],
    "speaking",
    week,
    now,
  );
  expect(students).toHaveLength(2);
  expect(columns[0].cell("former-student")).toBe("Present");
  expect(columns[2].cell("former-student")).toBe("N/A");
  expect(columns[2].lesson.roster).toHaveLength(1);
  expect(columns[3].cell("student-0")).toBe("N/A");
});
it("exposes only private, completed, unlinked absences", () => {
  for (const id of ["workshop", "course", "english", "speaking", "piano"]) {
    const l = { ...lesson(id), status: "Completed" as const };
    const p = { ...l.roster[0], mark: "Absent" as const };
    expect(!!handoff(l, p)).toBe(["speaking", "piano"].includes(id));
    for (const mark of statuses.filter((m) => m !== "Absent"))
      expect(handoff(l, { ...p, mark })).toBeUndefined();
    expect(handoff({ ...l, status: "Scheduled" }, p)).toBeUndefined();
  }
});
it("charges only uncovered Present and No-show for PER_SESSION, excluding included make-ups", () => {
  const l = { ...lesson("piano"), status: "Completed" as const };
  for (const mark of statuses) {
    const p = { ...l.roster[0], mark, prepaid: 0 };
    expect(billable(l, p)).toBe(mark === "Present" || mark === "No-show");
    expect(consumes(l, p)).toBe(false);
    expect(billable({ ...l, status: "Scheduled" }, p)).toBe(false);
    expect(billable({ ...l, includedFor: "original" }, p)).toBe(false);
    const covered = { ...p, prepaid: 1 };
    expect(consumes(l, covered)).toBe(mark === "Present");
    expect(billable(l, covered)).toBe(mark === "No-show");
  }
  const p = { ...l.roster[0], mark: "Present" as const };
  expect(consumes({ ...l, policy: "FIXED_MONTHLY" }, p)).toBe(false);
  expect(consumes({ ...l, kind: "Fixed Group" }, p)).toBe(false);
});
it("reserves and restores one enrollment credit across fixed private lessons", async () => {
  const first = { ...lesson("piano"), date: "2020-01-01" };
  const second = { ...lesson("piano-follow-up"), date: "2020-01-02" };
  const service = mockService([first, second], "", 0);
  async function save(mark: Mark, delivered = true) {
    const [current] = await service.list();
    const draft = draftFor(current);
    draft.marks[current.roster[0].id] = mark;
    await service.save(current, { ...draft, delivered });
    const [, next] = await service.list();
    return next.roster[0].prepaid;
  }
  expect(await save("Present", false)).toBe(1);
  expect(await save("Present")).toBe(0);
  expect(await save("Present")).toBe(0);
  expect(await save("Absent")).toBe(1);
  expect(await save("No-show")).toBe(1);
  expect(await save("Present")).toBe(0);
});
function mount(rows: Lesson[], fail = "") {
  const service = mockService(rows, fail, 0, [
    { id: "club", name: "Conversation club" },
    { id: "other", name: "Conversation club" },
    { id: "empty", name: "Biology" },
  ]);
  render(
    <MemoryRouter initialEntries={["/tutor/attendance?date=2020-01-01&classId=club"]}>
      <Attendance service={service} />
    </MemoryRouter>,
  );
  return userEvent.setup();
}
const row = { ...lesson("early"), date: "2020-01-01" };
it("isolates same-named classes, includes empty classes and switches periods", async () => {
  const user = mount([row, { ...row, id: "second", classId: "other", time: "18:00" }]);
  const select = await screen.findByLabelText("Class");
  await waitFor(() => expect(within(select).getAllByRole("option").some(option => (option as HTMLOptionElement).value === "other")).toBe(true));
  await user.selectOptions(select, "other");
  expect(screen.queryByText(row.time)).toBeNull();
  await screen.findByText("18:00");
  await user.click(screen.getByText("Month"));
  await user.click(screen.getByLabelText("Next period"));
  await screen.findByText("No lessons this month");
  await user.click(screen.getByLabelText("Previous period"));
  await screen.findByText("18:00");
  await user.selectOptions(select, "empty");
  await screen.findByText("No lessons this month");
  await user.click(screen.getByText("Week"));
  await screen.findByText("No lessons this week");
});
it("returns to the selected month and student after failure, discard, save and correction", async () => {
  const user = mount([row], row.id);
  await user.click(await screen.findByText("Month"));
  const click = async (name: string | RegExp) => user.click(await screen.findByRole("button", { name }));
  const choose = async (mark: string) =>
    user.click(
      within(await screen.findByRole("radiogroup", { name: "Mai Nguyen" })).getByRole("radio", {
        name: mark,
      }),
    );
  await click(/Mai Nguyen.*Pending/);
  await choose("Present");
  await click("Save attendance");
  await screen.findByText(/Could not save/);
  await click("Attendance");
  await click("Discard changes");
  await screen.findByText("0 of 2");
  await click(/Mai Nguyen.*Pending/);
  await choose("Present");
  await user.click(screen.getByRole("checkbox"));
  await click("Save attendance");
  await screen.findByText(/delivery confirmed/);
  await click("Attendance");
  expect(await screen.findByRole("button", { name: /Mai Nguyen.*Present/ })).toBe(
    document.activeElement,
  );
  expect(screen.getByRole("radio", { name: "Month", checked: true })).toBeTruthy();
  await screen.findByText("January 2020");
  await screen.findByText("1 of 2");
  await click(/View · Conversation/);
  await click("Correct attendance");
  await choose("Absent");
  await click("Save corrections");
  await screen.findByText("Corrections saved.");
  await click("Attendance");
  await screen.findByRole("button", { name: /Mai Nguyen.*Absent/ });
});

it("sorts both views by name then student ID and focuses the selected namesake", async () => {
  const roster = [
    { ...row.roster[0], name: "Zoe", studentId: "z", mark: "Present" as const },
    { ...row.roster[1], name: "Alex", studentId: "b", mark: "No-show" as const },
    {
      ...row.roster[1],
      name: "Alex",
      studentId: "a",
      id: "third",
      enrollmentId: "enrollment-a",
      mark: "Pending" as const,
    },
  ];
  const user = mount([{ ...row, status: "Completed", roster }]);
  const table = await screen.findByRole("table", { name: /Conversation club/ });
  const cells = within(table).getAllByRole("cell");
  expect(cells.slice(0, 3).map((cell) => cell.textContent)).toEqual(["Pending", "No-show", "Present"]);
  await user.click(within(cells[1]).getByRole("button"));
  const badges = Array.from(document.querySelectorAll(".att-person .pw-badge"));
  expect(badges.map((badge) => badge.textContent)).toEqual(["Pending", "No-show", "Present"]);
  expect(badges[0].classList.contains("pw-badge--accent")).toBe(true);
  expect(badges[1].classList.contains("pw-badge--warning")).toBe(true);
  expect(document.activeElement).toBe(badges[1].closest(".att-person"));
  expect(roster.map((p) => p.studentId)).toEqual(["z", "b", "a"]);
});
