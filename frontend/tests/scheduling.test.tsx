import { MonthGrid, StatusBadge } from "../src/components/ui";
import { fetchClasses } from "../src/services/class-service";
import { fetchCalendar } from "../src/services/scheduling-service";
import { addDays, formatDMY, mondayOf, parseISO, toISO } from "../src/lib/date";
import { DatePicker } from "../src/components/ui/date-picker";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LessonDetails } from "../src/features/scheduling/lesson-details";
import { ScheduleEditor } from "../src/features/scheduling/schedule-editor";
import { CalendarPage } from "../src/pages/tutor/calendar";
import { CLASSES, canChargeMakeupSeparately, isPrivateClass, availableMakeupStudents, lessonStudents, affectedLessons, buildPreview, conflictsFor, initialDraft, sampleLessons } from "../src/features/scheduling/schedule-model";


const calendarStore = vi.hoisted(() => ({ lessons: [] as import("../src/features/scheduling/schedule-model").Lesson[] }));
vi.mock("../src/services/class-service", async (original) => ({
  ...await original<typeof import("../src/services/class-service")>(),
  fetchClasses: vi.fn(async () => CLASSES.map(item => ({ ...item, status: "PUBLISHED", enrollmentCount: item.students.length }))),
}));
vi.mock("../src/services/scheduling-service", () => ({
  fetchCalendar: vi.fn(async () => calendarStore.lessons.map(item => ({ ...item }))),
  fetchLessonHistory: vi.fn(async () => []),
  previewCalendarSchedule: vi.fn(async () => {}),
  saveCalendarLesson: vi.fn(async () => ({})),
  cancelCalendarLesson: vi.fn(async (id: string) => {
    calendarStore.lessons = calendarStore.lessons.map(item => item.id === id ? { ...item, status: "cancelled" } : item);
    return {};
  }),
}));
beforeEach(() => { window.history.replaceState(null, "", "/"); calendarStore.lessons = sampleLessons(); });
async function renderCalendar() {
  render(<CalendarPage />);
  const target = calendarStore.lessons[0];
  await screen.findByRole("button", { name: `Manage Math 9 on ${target.date}` });
}

afterEach(cleanup);
const lessons = sampleLessons(new Date(2026, 11, 14));
const privateAbsence = { ...lessons.find((lesson) => lesson.classId === "english")!, absentStudents: ["Binh Tran"] };

async function pickAgendaDate(user: ReturnType<typeof userEvent.setup>, label: string, iso: string) {
  const trigger = screen.getByRole("button", { name: label, exact: true });
  const [day, month, year] = trigger.textContent!.split("/").map(Number);
  const initial = new Date(year, month - 1, day);
  const target = parseISO(iso);
  await user.click(trigger);
  const picker = screen.getByRole("dialog", { name: "Choose date" });
  const difference = (target.getFullYear() - initial.getFullYear()) * 12 + target.getMonth() - initial.getMonth();
  for (let step = 0; step < Math.abs(difference); step += 1) {
    await user.click(within(picker).getByRole("button", { name: difference > 0 ? "Next month" : "Previous month" }));
  }
  await user.click(within(picker).getByRole("button", { name: formatDMY(target), exact: true }));
}

it("generates an exact recurrence count across months and an inclusive date range", () => {
  const draft = { ...initialDraft("2026-12-14"), repeat: true, weekdays: [0, 2], count: 12 };
  const result = buildPreview(draft, "create", []);
  expect(result.error).toBe("");
  expect(result.lessons).toHaveLength(12);
  expect(result.lessons[11].date).toBe("2027-01-20");
  const byDate = buildPreview({ ...draft, ending: "date", until: "2026-12-21" }, "create", []);
  expect(byDate.lessons.map((lesson) => lesson.date)).toEqual(["2026-12-14", "2026-12-16", "2026-12-21"]);
});

it("rejects invalid recurrence and time ranges", () => {
  expect(buildPreview({ ...initialDraft("2026-12-14"), repeat: true, weekdays: [] }, "create", []).error).toMatch(/weekday/);
  expect(buildPreview({ ...initialDraft("2026-12-14"), end: "15:00" }, "create", []).error).toMatch(/End time/);
  expect(buildPreview({ ...initialDraft("2026-12-14"), repeat: true, count: 0 }, "create", []).error).toMatch(/104/);
});

it("detects overlaps across classes, allows adjacent times and ignores cancelled lessons", () => {
  const draft = { ...initialDraft("2026-12-16"), classId: "english" };
  const proposed = buildPreview(draft, "create", lessons).lessons;
  expect(conflictsFor(proposed, lessons)).toHaveLength(1);
  const adjacent = buildPreview({ ...draft, start: "17:30", end: "18:00" }, "create", lessons).lessons;
  expect(conflictsFor(adjacent, lessons)).toHaveLength(0);
  expect(conflictsFor(proposed, lessons.map((lesson) => ({ ...lesson, status: "cancelled" })))).toHaveLength(0);
});

it("reschedules one occurrence or following occurrences without self-conflicts or changing history", () => {
  const original = lessons[1];
  const draft = initialDraft(original.date, original);
  expect(conflictsFor(buildPreview(draft, "reschedule", lessons, original).lessons, lessons)).toHaveLength(0);
  expect(buildPreview(draft, "reschedule", lessons, original).lessons).toHaveLength(1);
  const shifted = buildPreview({ ...draft, date: "2026-12-17", scope: "future" }, "reschedule", lessons, original);
  expect(shifted.lessons).toHaveLength(5);
  expect(shifted.lessons[0].date).toBe("2026-12-17");
  expect(shifted.lessons[0].history[0]).toContain("2026-12-16");
  expect(lessons[1].date).toBe("2026-12-16");
  expect(affectedLessons(lessons, original, "future").some((lesson) => lesson.id === lessons[0].id)).toBe(false);
});

it("links a make-up to a single recorded absence and requires confirmation of a valid extra fee", () => {
  const original = privateAbsence;
  const draft = { ...initialDraft(original.date, original), date: "2026-12-16", fee: "additional" as const, amount: "0" };
  expect(buildPreview(draft, "makeup", lessons, original).error).toMatch(/fee/);
  const makeup = buildPreview({ ...draft, amount: "150000" }, "makeup", lessons, original).lessons[0];
  expect(makeup.student).toBe("Binh Tran");
  expect(makeup.originalId).toBe(original.id);
  expect(makeup.amount).toBe(150000);
  expect(buildPreview({ ...draft, students: ["An Nguyen"] }, "makeup", lessons, original).error).toMatch(/absence/);
  expect(buildPreview({ ...draft, amount: "150000" }, "makeup", [...lessons, makeup], original).error).toMatch(/already/);
});

it("blocks confirmation of overlapping lessons and discards an unconfirmed draft", async () => {
  const onSave = vi.fn();
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(<ScheduleEditor mode="create" date="2026-12-16" lessons={lessons} onSave={onSave} onClose={onClose} />);
  await user.click(screen.getByRole("button", { name: "Preview & check conflicts" }));
  expect(screen.getByText("Schedule conflicts found")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirm 1 lesson(s)" })).toHaveProperty("disabled", true);
  expect(onSave).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Back to edit" }));
  await user.click(screen.getByRole("button", { name: "Discard" }));
  expect(onClose).toHaveBeenCalledOnce();
});

it("previews and confirms a lesson using the existing form components", async () => {
  const onSave = vi.fn();
  const user = userEvent.setup();
  render(<ScheduleEditor mode="create" date="2026-12-20" lessons={lessons} onSave={onSave} onClose={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Preview & check conflicts" }));
  expect(screen.getByText("No schedule conflicts")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Confirm 1 lesson(s)" }));
  expect(onSave).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ date: "2026-12-20" })]), "create", expect.any(Object), expect.any(String));
});

it("cancels a lesson only after confirmation and keeps it in the agenda", async () => {
  const user = userEvent.setup();
  const target = sampleLessons().find((lesson) => lesson.classId === "english")!;
  await renderCalendar();
  await user.click(screen.getByRole("button", { name: `Manage English 7 on ${target.date}` }));
  await user.click(screen.getByRole("button", { name: "Cancel lesson" }));
  await user.click(screen.getByRole("button", { name: "Keep lessons" }));
  expect(within(screen.getByRole("dialog")).getByText("Scheduled")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Cancel lesson" }));
  await user.click(screen.getByRole("button", { name: "Confirm cancellation" }));
  const manage = screen.getByRole("button", { name: `Manage English 7 on ${target.date}` });
  await waitFor(() => expect(within(manage.closest("tr")!).getByText("Cancelled")).toBeTruthy());
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("requires a valid additional fee and previews the selected student's make-up", async () => {
  const onSave = vi.fn();
  const user = userEvent.setup();
  render(<ScheduleEditor mode="makeup" date="2026-12-14" original={privateAbsence} lessons={lessons} onSave={onSave} onClose={vi.fn()} />);
  await user.click(screen.getByRole("radio", { name: "Charge separately" }));
  await user.click(screen.getByRole("button", { name: "Preview & check conflicts" }));
  expect(screen.getByText("Enter an additional fee greater than zero.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirm 0 lesson(s)" })).toHaveProperty("disabled", true);
  await user.click(screen.getByRole("button", { name: "Back to edit" }));
  await user.type(screen.getByRole("spinbutton", { name: "Additional fee per student (VND)" }), "150000");
  await user.click(screen.getByRole("button", { name: "Preview & check conflicts" }));
  await user.click(screen.getByRole("button", { name: "Confirm 1 lesson(s)" }));
  expect(onSave).toHaveBeenCalledWith([expect.objectContaining({ student: "Binh Tran", originalId: "english-0", fee: "additional", amount: 150000 })], "makeup", expect.any(Object), expect.any(String));
});

it("searches student names and combines agenda filters without filtering the calendar", async () => {
  const user = userEvent.setup();
  await renderCalendar();
  const agenda = screen.getByRole("table", { name: "Lesson agenda" });
  const calendar = screen.getByRole("group", { name: "Week schedule" });
  await user.type(screen.getByRole("searchbox", { name: "Search lessons" }), "  an NGUYEN  ");
  expect(within(agenda).queryByText("English 7")).toBeNull();
  expect(within(agenda).getAllByText("Math 9").length).toBeGreaterThan(0);
  expect(within(calendar).getByRole("button", { name: /English 7/ })).toBeTruthy();
  await user.selectOptions(screen.getByRole("combobox", { name: "Filter by class" }), "english");
  expect(within(agenda).getByText("No matching lessons")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(within(agenda).getAllByText("English 7")).toHaveLength(1);
  await user.selectOptions(screen.getByRole("combobox", { name: "Filter by status" }), "cancelled");
  expect(within(agenda).getByText("No matching lessons")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(within(agenda).getAllByText("English 7")).toHaveLength(1);
});

it("defaults agenda dates to the active calendar period and resets pagination when it changes", async () => {
  const user = userEvent.setup();
  await renderCalendar();
  const week = mondayOf(new Date());
  expect(screen.getByRole("button", { name: "Start date", exact: true }).textContent).toBe(formatDMY(week));
  expect(screen.getByRole("button", { name: "End date", exact: true }).textContent).toBe(formatDMY(addDays(week, 6)));
  const mode = screen.getByRole("radiogroup", { name: "Calendar mode" });
  await user.click(within(mode).getByRole("radio", { name: "Month" }));
  const now = new Date();
  expect(screen.getByRole("button", { name: "Start date", exact: true }).textContent).toBe(formatDMY(new Date(now.getFullYear(), now.getMonth(), 1)));
  await user.click(within(mode).getByRole("radio", { name: "Year" }));
  const yearSchedule = screen.getByRole("group", { name: "Year schedule" });
  expect(within(yearSchedule).getAllByRole("heading", { level: 3 })).toHaveLength(12);
  const monthRows = yearSchedule.querySelectorAll("tr");
  expect(monthRows).toHaveLength(3);
  monthRows.forEach((row) => expect(row.children).toHaveLength(4));
  expect(screen.getByRole("button", { name: "Start date", exact: true }).textContent).toBe(`01/01/${now.getFullYear()}`);
  expect(screen.getByRole("button", { name: "End date", exact: true }).textContent).toBe(`31/12/${now.getFullYear()}`);
  await user.click(screen.getByRole("button", { name: "Next period" }));
  expect(screen.getByRole("heading", { name: String(now.getFullYear() + 1), exact: true })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Start date", exact: true }).textContent).toBe(`01/01/${now.getFullYear() + 1}`);
  expect(within(screen.getByRole("navigation", { name: "Lesson pages" })).getByRole("button", { name: "Page 1" }).getAttribute("aria-current")).toBe("page");
  await user.click(screen.getByRole("button", { name: "To today" }));
  expect(screen.getByRole("heading", { name: String(now.getFullYear()), exact: true })).toBeTruthy();
  await user.click(within(mode).getByRole("radio", { name: "Week" }));
  expect(screen.getByRole("group", { name: "Week schedule" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Start date", exact: true }).textContent).toBe(formatDMY(week));
});
it("uses compact months for the year and opens the selected month", async () => {
  const user = userEvent.setup();
  await renderCalendar();
  await user.click(within(screen.getByRole("radiogroup", { name: "Calendar mode" })).getByRole("radio", { name: "Year" }));
  const year = new Date().getFullYear();
  const january = screen.getByRole("group", { name: `January ${year}` });
  expect(within(january).getByRole("heading", { name: "January" })).toBeTruthy();
  expect(within(january).queryByRole("button", { name: "Previous month" })).toBeNull();
  expect(within(january).queryByText("Math 9")).toBeNull();
  await user.click(within(january).getByRole("button", { name: `15/01/${year}` }));
  expect(within(screen.getByRole("radiogroup", { name: "Calendar mode" })).getByRole("radio", { name: "Month" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("heading", { name: `January ${year}` })).toBeTruthy();
});

it("keeps date picker navigation and date selection after sharing the mini calendar", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<DatePicker label="Lesson date" value="2026-12-14" onChange={onChange} />);
  await user.click(screen.getByRole("button", { name: "Lesson date" }));
  const picker = screen.getByRole("dialog", { name: "Choose date" });
  await user.click(within(picker).getByRole("button", { name: "Next month" }));
  expect(within(picker).getByRole("heading", { name: "January 2027" })).toBeTruthy();
  await user.click(within(picker).getByRole("button", { name: "Previous month" }));
  await user.click(within(picker).getByRole("button", { name: "16/12/2026" }));
  expect(onChange).toHaveBeenCalledWith("2026-12-16");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("allows an independent inclusive date range and can return to calendar dates", async () => {
  const user = userEvent.setup();
  await renderCalendar();
  const target = sampleLessons()[2];
  await pickAgendaDate(user, "End date", target.date);
  await pickAgendaDate(user, "Start date", target.date);
  const agenda = screen.getByRole("table", { name: "Lesson agenda" });
  expect(within(agenda).getAllByRole("row")).toHaveLength(2);
  expect(within(agenda).getByText(formatDMY(parseISO(target.date)))).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Next period" }));
  expect(within(agenda).getAllByRole("row")).toHaveLength(2);
  expect(screen.getByRole("button", { name: "End date", exact: true }).textContent).toBe(formatDMY(parseISO(target.date)));
  await user.click(screen.getByRole("button", { name: "Use calendar dates" }));
  const newWeek = addDays(mondayOf(new Date()), 7);
  expect(screen.getByRole("button", { name: "Start date", exact: true }).textContent).toBe(formatDMY(newWeek));
  expect(screen.getByRole("button", { name: "End date", exact: true }).textContent).toBe(formatDMY(addDays(newWeek, 6)));
  expect(screen.queryByText("Custom date range")).toBeNull();
});
it("hides attendance summaries on the calendar, highlights absences neutrally, and opens full attendance", async () => {
  const user = userEvent.setup();
  await renderCalendar();
  const calendar = screen.getByRole("group", { name: "Week schedule" });
  const lesson = within(calendar).getByRole("button", { name: /Math 9,.*has student absences/ });
  expect(lesson.classList.contains("pw-session--absent")).toBe(false);
  expect(lesson.classList.contains("pw-session--has-absences")).toBe(true);
  expect(within(calendar).queryByText("1/2 present")).toBeNull();
  expect(within(calendar).queryByText("Not recorded")).toBeNull();
  expect(within(calendar).queryByText("An Nguyen")).toBeNull();
  expect(within(calendar).queryByText("Chi Le")).toBeNull();
  await user.click(lesson);
  const dialog = screen.getByRole("dialog", { name: "Math 9" });
  const attendance = within(dialog).getByRole("table", { name: "Student attendance" });
  expect(within(within(attendance).getByText("An Nguyen").closest("tr")!).getByText("Absent")).toBeTruthy();
  expect(within(within(attendance).getByText("Chi Le").closest("tr")!).getByText("Present")).toBeTruthy();
  expect(within(dialog).getByText(/1h 30m/)).toBeTruthy();
  await user.click(within(dialog).getByText("Change history"));
  expect(within(dialog).getByText("No changes yet.")).toBeTruthy();
  expect(within(dialog).queryByRole("button", { name: "Schedule make-up" })).toBeNull();
});

it("shows attendance as read-only in lesson details", async () => {
  const user = userEvent.setup();
  await renderCalendar();
  const target = sampleLessons()[0];
  await user.click(screen.getByRole("button", { name: `Manage Math 9 on ${target.date}` }));
  const dialog = screen.getByRole("dialog", { name: "Math 9" });
  expect(within(dialog).getByText("1/2 students present")).toBeTruthy();
  expect(within(dialog).getByRole("table", { name: "Student attendance" })).toBeTruthy();
  expect(within(dialog).queryByRole("button", { name: "Edit attendance" })).toBeNull();
  expect(within(dialog).queryByRole("button", { name: "Save attendance" })).toBeNull();
  expect(within(dialog).queryByRole("combobox")).toBeNull();
  expect(within(dialog).queryByRole("button", { name: "Schedule make-up" })).toBeNull();
});
it("paginates lessons with numbered pages and previous/next controls, resetting when filters change", async () => {
  const user = userEvent.setup();
  await renderCalendar();
  const sample = sampleLessons();
  await pickAgendaDate(user, "End date", sample[5].date);
  await pickAgendaDate(user, "Start date", sample[0].date);
  const agenda = screen.getByRole("table", { name: "Lesson agenda" });
  const pager = screen.getByRole("navigation", { name: "Lesson pages" });
  expect(within(agenda).getAllByRole("row")).toHaveLength(6);
  expect(screen.getByText("Showing 1–5 of 9 lessons")).toBeTruthy();
  expect(within(pager).getByRole("button", { name: "Previous page" })).toHaveProperty("disabled", true);
  await user.click(within(pager).getByRole("button", { name: "Next page" }));
  expect(within(agenda).getAllByRole("row")).toHaveLength(5);
  expect(screen.getByText("Showing 6–9 of 9 lessons")).toBeTruthy();
  expect(within(pager).getByRole("button", { name: "Next page" })).toHaveProperty("disabled", true);
  await user.click(within(pager).getByRole("button", { name: "Previous page" }));
  expect(screen.getByText("Showing 1–5 of 9 lessons")).toBeTruthy();
  await user.click(within(pager).getByRole("button", { name: "Page 2" }));
  expect(within(pager).getByRole("button", { name: "Page 2" }).getAttribute("aria-current")).toBe("page");
  await user.type(screen.getByRole("searchbox", { name: "Search lessons" }), "Math");
  expect(within(agenda).getAllByRole("row")).toHaveLength(6);
  expect(screen.getByText("Showing 1–5 of 6 lessons")).toBeTruthy();
  await user.click(within(pager).getByRole("button", { name: "Page 2" }));
  expect(within(agenda).getAllByRole("row")).toHaveLength(2);
  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(within(pager).getByRole("button", { name: "Page 1" }).getAttribute("aria-current")).toBe("page");
  expect(within(agenda).getAllByRole("row")).toHaveLength(4);
});
it("allows make-ups only for explicit Fixed Private and Flexible Private class types", () => {
  expect(isPrivateClass("FIXED_PRIVATE")).toBe(true);
  expect(isPrivateClass("FLEXIBLE_PRIVATE")).toBe(true);
  for (const type of ["FIXED_GROUP", "COURSE", "WORKSHOP", undefined] as const) expect(isPrivateClass(type)).toBe(false);
  const original = lessons[0];
  const draft = { ...initialDraft(original.date, original), date: "2026-12-15" };
  expect(buildPreview(draft, "makeup", lessons, original).error).toMatch(/Private classes only/);
  expect(availableMakeupStudents(original, lessons)).toEqual([]);
  expect(buildPreview({ ...draft, classId: "english" }, "makeup", lessons, original).lessons).toEqual([]);
});

it("limits a private make-up to one recorded absence and permits replacement after cancellation", () => {
  const original = privateAbsence;
  const draft = { ...initialDraft(original.date, original), date: "2026-12-16" };
  expect(buildPreview({ ...draft, students: ["Binh Tran", "An Nguyen"] }, "makeup", lessons, original).error).toMatch(/exactly one/);
  expect(buildPreview({ ...draft, students: [] }, "makeup", lessons, original).error).toMatch(/exactly one/);
  const makeup = buildPreview(draft, "makeup", lessons, original).lessons[0];
  expect(lessonStudents(makeup)).toEqual(["Binh Tran"]);
  expect(makeup.amount).toBe(0);
  expect(availableMakeupStudents(original, [...lessons, makeup])).toEqual([]);
  expect(buildPreview(draft, "makeup", [...lessons, makeup], original).error).toMatch(/already/);
  expect(buildPreview(draft, "makeup", [...lessons, { ...makeup, status: "cancelled" }], original).error).toBe("");
});

it("shows the make-up action for a private absence and selects only its student", async () => {
  const user = userEvent.setup();
  const onMakeup = vi.fn();
  const details = render(<LessonDetails lesson={privateAbsence} onMakeup={onMakeup} onClose={vi.fn()} onReschedule={vi.fn()} onCancel={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Schedule make-up" }));
  expect(onMakeup).toHaveBeenCalledOnce();
  details.unmount();
  const onSave = vi.fn();
  render(<ScheduleEditor mode="makeup" date={privateAbsence.date} original={privateAbsence} lessons={lessons} onSave={onSave} onClose={vi.fn()} />);
  expect(screen.getByRole("checkbox", { name: "Binh Tran" })).toHaveProperty("checked", true);
  expect(screen.queryByRole("button", { name: "Select all students" })).toBeNull();
  await user.click(screen.getByRole("checkbox", { name: "Binh Tran" }));
  await user.click(screen.getByRole("button", { name: "Preview & check conflicts" }));
  expect(screen.getByText("Select exactly one student with a recorded absence.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirm 0 lesson(s)" })).toHaveProperty("disabled", true);
  expect(onSave).not.toHaveBeenCalled();
});

it("blocks a group make-up even if its editor is opened directly", async () => {
  const onSave = vi.fn();
  const user = userEvent.setup();
  render(<ScheduleEditor mode="makeup" date={lessons[0].date} original={lessons[0]} lessons={lessons} onSave={onSave} onClose={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Preview & check conflicts" }));
  expect(screen.getByText("Make-up is available for Private classes only.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirm 0 lesson(s)" })).toHaveProperty("disabled", true);
  expect(onSave).not.toHaveBeenCalled();
});

it("opens the date picker outside the dialog scroll area and closes it without closing the lesson form", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(<ScheduleEditor mode="create" date="2026-12-16" lessons={lessons} onSave={vi.fn()} onClose={onClose} />);
  const dialog = screen.getByRole("dialog", { name: "Schedule lessons" });
  const scrollBody = dialog.querySelector(".pw-dialog__body")!;
  await user.click(screen.getByRole("button", { name: "Start date", exact: true }));
  const picker = screen.getByRole("dialog", { name: "Choose date" });
  expect(scrollBody.contains(picker)).toBe(false);
  expect(dialog.contains(picker)).toBe(true);
  expect(picker.style.top).not.toBe("");
  await user.click(within(picker).getByRole("button", { name: "Next month" }));
  expect(screen.getByRole("dialog", { name: "Choose date" })).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Choose date" })).toBeNull();
  expect(screen.getByRole("dialog", { name: "Schedule lessons" })).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Start date", exact: true }));
});

for (const policy of ["FIXED_MONTHLY", "PER_SESSION"] as const) it(`allows only included make-ups for ${policy}`, async () => {
  const user = userEvent.setup();
  const onSave = vi.fn();
  const classes = [{ id: privateAbsence.classId, name: "Private class", classType: "FIXED_PRIVATE" as const, tuitionPolicy: policy, students: ["Binh Tran"] }];
  render(<ScheduleEditor mode="makeup" date={privateAbsence.date} original={privateAbsence} classes={classes} lessons={lessons} onSave={onSave} onClose={vi.fn()} />);
  const separately = screen.getByRole("radio", { name: /Charge separately/ });
  expect(separately).toHaveProperty("disabled", true);
  await user.click(separately);
  expect(screen.getByRole("radio", { name: /Included in existing fee/ })).toHaveProperty("checked", true);
  expect(screen.queryByRole("spinbutton", { name: "Additional fee per student (VND)" })).toBeNull();
  const draft = { ...initialDraft(privateAbsence.date, privateAbsence), date: "2026-12-16", fee: "additional" as const, amount: "150000" };
  expect(buildPreview(draft, "makeup", lessons, privateAbsence, classes).error).toBe("This tuition policy allows included make-ups only.");
  await user.click(screen.getByRole("button", { name: "Preview & check conflicts" }));
  await user.click(screen.getByRole("button", { name: "Confirm 1 lesson(s)" }));
  expect(onSave).toHaveBeenCalledWith([expect.objectContaining({ fee: "included", amount: 0 })], "makeup", expect.objectContaining({ fee: "included" }), expect.any(String));
});

it("allows separate make-up fees only for supported rate policies", () => {
  for (const policy of ["PER_SCHEDULED_SESSION", "PER_ATTENDED_SESSION", "HOURLY", "PER_BOOKED_SESSION"] as const) expect(canChargeMakeupSeparately(policy)).toBe(true);
  for (const policy of ["FIXED_MONTHLY", "PER_SESSION", "FIXED_COURSE_FEE", "ONE_TIME_WORKSHOP_FEE", undefined] as const) expect(canChargeMakeupSeparately(policy)).toBe(false);
});

it("starts the visible week before the class list resolves and reuses classes on navigation", async () => {
  vi.mocked(fetchClasses).mockClear();
  vi.mocked(fetchCalendar).mockClear();
  let release!: () => void;
  vi.mocked(fetchClasses).mockImplementationOnce(() => new Promise(resolve => {
    release = () => resolve([]);
  }));
  const monday = mondayOf(new Date());
  render(<CalendarPage />);
  expect(vi.mocked(fetchCalendar).mock.calls[0].slice(0, 2)).toEqual([toISO(monday), toISO(addDays(monday, 7))]);
  release();
  await waitFor(() => expect(screen.getByRole("button", { name: "Schedule lessons" }).hasAttribute("disabled")).toBe(false));
  await userEvent.setup().click(screen.getByRole("button", { name: "Next period" }));
  expect(vi.mocked(fetchCalendar).mock.calls.at(-1)?.slice(0, 2)).toEqual([toISO(addDays(monday, 7)), toISO(addDays(monday, 14))]);
  expect(fetchClasses).toHaveBeenCalledTimes(1);
});

it("distinguishes lesson statuses in the agenda and month grid", () => {
  const tones = { completed: "success", scheduled: "accent", cancelled: "danger" } as const;
  const rows = (Object.keys(tones) as Array<keyof typeof tones>).map(status => ({
    id: status, status, student: status, start: "09:00", end: "10:00", date: "2090-01-20",
  }));
  const { container } = render(<>
    {rows.map(row => <StatusBadge key={row.id} status={row.status} />)}
    <MonthGrid year={2090} month={0} sessions={rows} />
  </>);
  for (const { status } of rows) {
    const badge = container.querySelector(".pw-badge--" + tones[status]);
    expect(badge?.textContent?.toLowerCase()).toBe(status);
    expect(badge?.querySelector("svg")).toBeTruthy();
    expect(container.querySelector(".pw-mchip--" + status + " svg")).toBeTruthy();
  }
});

it("previews independent private times in date order and identifies overlapping rows", () => {
  const classes = [{ id: "flex", classType: "FLEXIBLE_PRIVATE" as const, name: "Piano", students: [] }];
  const draft = { ...initialDraft("2030-01-08", undefined, classes), additionalSlots: [
    { ...initialDraft("2030-01-03"), start: "08:00", end: "08:45" },
    { ...initialDraft("2030-01-08"), start: "17:30", end: "19:00" },
  ] };
  const preview = buildPreview(draft, "create", [], undefined, classes);
  expect(preview.lessons.map(row => [row.date, row.start, row.end])).toEqual([
    ["2030-01-03", "08:00", "08:45"],
    ["2030-01-08", "16:00", "17:30"],
    ["2030-01-08", "17:30", "19:00"],
  ]);
  draft.additionalSlots[1].start = "17:15";
  expect(buildPreview(draft, "create", [], undefined, classes).error).toMatch(/Slots 1 and 3 overlap/);
});

it("checks later occurrences of each weekly slot against individual dates", () => {
  const classes = [{ id: "flex", classType: "FLEXIBLE_PRIVATE" as const, name: "Piano", students: [] }];
  const draft = { ...initialDraft("2030-01-15", undefined, classes), additionalSlots: [
    { ...initialDraft("2030-01-08"), repeat: true, count: 3 },
    { ...initialDraft("2030-01-09"), repeat: true, ending: "date", until: "2030-01-16" },
  ] };
  expect(buildPreview(draft, "create", [], undefined, classes).error).toMatch(/Slots 1 and 2 overlap on 2030-01-15/);
  draft.date = "2030-01-17";
  expect(buildPreview(draft, "create", [], undefined, classes).lessons.map(row => row.date))
    .toEqual(["2030-01-08", "2030-01-09", "2030-01-15", "2030-01-16", "2030-01-17", "2030-01-22"]);
});

it("hides open private slots from the tutor grid and agenda while showing confirmed bookings", async () => {
  const fixed = calendarStore.lessons[0];
  const privateTime = calendarStore.lessons.find(lesson => lesson.classId === "english")!;
  const open = { ...privateTime, classType: "FLEXIBLE_PRIVATE" as const, availability: true,
    subject: "Available slot", status: "pending" as const };
  calendarStore.lessons = [fixed, open];
  await renderCalendar();
  const grid = screen.getByRole("group", { name: "Week schedule" });
  const agenda = screen.getByRole("table", { name: "Lesson agenda" });
  expect(within(grid).queryByRole("button", { name: /English 7/ })).toBeNull();
  expect(within(agenda).queryByText("English 7")).toBeNull();

  calendarStore.lessons = [fixed, { ...privateTime, classType: "FLEXIBLE_PRIVATE", bookedSlot: true }];
  cleanup();
  await renderCalendar();
  expect(within(screen.getByRole("group", { name: "Week schedule" })).getByRole("button", { name: /English 7/ })).toBeTruthy();
  expect(within(screen.getByRole("table", { name: "Lesson agenda" })).getByText("English 7")).toBeTruthy();
});
