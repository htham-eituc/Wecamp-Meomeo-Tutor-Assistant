import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TutorClassMembersPage } from "../src/pages/tutor/class-members";
import * as classes from "../src/services/class-service";
import * as students from "../src/features/students/student-service";
import * as enrollments from "../src/features/students/enrollment-service";
import * as invites from "../src/features/students/invitation-service";

vi.mock("../src/services/class-service", async original => ({
  ...await original<typeof classes>(), fetchClass: vi.fn(), fetchClassMembers: vi.fn(),
  fetchUpcomingLessons: vi.fn(), updateClass: vi.fn(),
}));
vi.mock("../src/features/students/student-service", async original => ({
  ...await original<typeof students>(), getStudent: vi.fn(), listStudents: vi.fn(), updateStudent: vi.fn(), createStudent: vi.fn(),
}));
vi.mock("../src/features/students/enrollment-service", async original => ({
  ...await original<typeof enrollments>(), listEnrollments: vi.fn(), createEnrollment: vi.fn(), updateEnrollment: vi.fn(),
}));
vi.mock("../src/features/students/invitation-service", async original => ({
  ...await original<typeof invites>(), getInviteStatus: vi.fn(), createInvitation: vi.fn(),
}));

const cls: classes.ClassItem = {
  id: "math", tutorId: "tutor", name: "Math", subject: "Math", description: null, coverImagePath: null,
  classType: "FIXED_GROUP", tuitionPolicy: "FIXED_MONTHLY", tuitionAmount: 500000, capacity: 8,
  totalSessions: null, selfEnrollmentEnabled: true, publicCode: null, enrollmentCount: 1, nextPriceEffectiveFrom: "2027-02-01",
  status: "PUBLISHED", publishedAt: null, archivedAt: null, createdAt: "", updatedAt: "",
};
const an: students.Student = {
  id: "an", fullName: "Minh An", email: "an@example.test", phone: "0901234567", parentName: null,
  parentEmail: null, parentPhone: null, notes: "Prefers morning sessions", status: "ACTIVE", linked: false, correctionNote: null,
  inviteState: "none", canInvite: true,
};
const binh: students.Student = { ...an, id: "binh", fullName: "Gia Binh" };
const current: enrollments.Enrollment = {
  id: "enrollment", studentId: an.id, classId: cls.id, className: cls.name, startsOn: "2026-01-01", endsOn: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(classes.fetchClass).mockResolvedValue(cls);
  vi.mocked(classes.fetchUpcomingLessons).mockResolvedValue([]);
  vi.mocked(classes.fetchClassMembers).mockResolvedValue({
    class: { ...cls, activeStudentCount: 1, scheduledLessonCount: 0 }, recurringSchedules: [],
    items: [{ ...current, status: "active", canEdit: true, student: {
      id: an.id, fullName: an.fullName, phone: an.phone, avatarPath: null, linked: false, inviteState: "none", canInvite: true,
    } }],
  });
  vi.mocked(students.getStudent).mockImplementation(async id => id === an.id ? an : binh);
  vi.mocked(students.listStudents).mockResolvedValue([an, binh, { ...an, id: "archived", fullName: "Archived learner", status: "ARCHIVED" }]);
  vi.mocked(enrollments.listEnrollments).mockImplementation(async id => id === an.id
    ? [current, { ...current, id: "english", classId: "english", className: "English" }] : []);
  vi.mocked(invites.getInviteStatus).mockResolvedValue({ linked: false, state: "none", invitation: null });
});
afterEach(cleanup);

function renderStudents() {
  return render(<MemoryRouter initialEntries={["/tutor/classes/math?tab=students"]}>
    <Routes><Route path="/tutor/classes/:classId" element={<TutorClassMembersPage />} /></Routes>
  </MemoryRouter>);
}

it("keeps the class sections visible while class details are loading", async () => {
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  vi.mocked(classes.fetchClass).mockImplementation(async () => { await gate; return cls; });
  vi.mocked(classes.fetchClassMembers).mockImplementation(async () => {
    await gate;
    return {
      class: { ...cls, activeStudentCount: 1, scheduledLessonCount: 0 }, recurringSchedules: [], items: [],
    };
  });
  renderStudents();

  expect(screen.getByRole("heading", { name: "Class" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "All classes" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Overview" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Students" })).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Loading class…");

  await act(async () => { finish(); });
  expect(await screen.findByRole("heading", { name: "Math" })).toBeTruthy();
});

it("edits on Overview and keeps the same page on cancel and save", async () => {
  const saved = { ...cls, name: "Math Grade 7", capacity: 10 };
  vi.mocked(classes.updateClass).mockImplementation(async () => {
    vi.mocked(classes.fetchClass).mockResolvedValue(saved);
    return saved;
  });
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={["/tutor/classes/math"]}>
    <Routes>
      <Route path="/tutor/classes/:classId" element={<TutorClassMembersPage />} />
      <Route path="/tutor/classes" element={<h1>Classes listing</h1>} />
    </Routes>
  </MemoryRouter>);
  const edit = await screen.findByRole("button", { name: "Edit class" });
  expect(screen.getByRole("link", { name: "All classes" }).getAttribute("href")).toBe("/tutor/classes");
  expect(screen.getByRole("link", { name: "View calendar" }).getAttribute("href")).toBe("/tutor/calendar");
  expect(screen.getByText("No lessons scheduled yet")).toBeTruthy();
  await user.click(edit);
  const editor = screen.getByRole("dialog", { name: "Edit class" });
  expect(within(editor).getByText(/New price takes effect on 1 February 2027/)).toBeTruthy();
  expect(screen.getByRole("tabpanel", { hidden: true })).toBeTruthy();
  await user.click(within(editor).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(classes.updateClass).not.toHaveBeenCalled();

  await user.click(edit);
  const name = screen.getByRole("textbox", { name: "Class name" });
  await user.clear(name);
  await user.type(name, "Math Grade 7");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("heading", { name: "Math Grade 7" })).toBeTruthy();
  expect(screen.getByText("Seats").nextElementSibling?.textContent).toBe("10");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(classes.updateClass).toHaveBeenCalledWith(cls.id, expect.objectContaining({ name: "Math Grade 7" }));
  expect(classes.updateClass).not.toHaveBeenCalledWith(cls.id, expect.objectContaining({ tuitionAmount: expect.anything() }));
});

it("separates active, upcoming and seats", async () => {
  const row = (id: string, status: "active" | "upcoming") => ({ ...current, id, status, canEdit: true, student: {
    id, fullName: id, phone: null, avatarPath: null, linked: false, inviteState: "none" as const, canInvite: true,
  } });
  vi.mocked(classes.fetchClassMembers).mockResolvedValue({
    class: { ...cls, activeStudentCount: 1, scheduledLessonCount: 0 },
    recurringSchedules: [], items: [row("a", "active"), row("b", "upcoming")],
  });
  renderStudents();
  expect(await screen.findByText("1 active, 1 upcoming, 8 seats")).toBeTruthy();
});

it("fixes the student from a correction request, then returns to the invitation", async () => {
  vi.mocked(invites.getInviteStatus).mockResolvedValue({ linked: false, state: "correction-requested",
    invitation: { recipientEmail: an.email!, expiresAt: "2099-01-01T00:00:00Z", correctionNote: "Wrong name" } });
  vi.mocked(students.updateStudent).mockResolvedValue({ ...an, fullName: "Minh Anh" });
  const user = userEvent.setup();
  renderStudents();
  await user.click(await screen.findByRole("button", { name: "Invite to MeoDesk for Minh An" }));
  await user.click(await screen.findByRole("button", { name: "Edit student" }));
  const editor = await screen.findByRole("dialog", { name: "Edit student" });
  await user.type(within(editor).getByRole("textbox", { name: /Full name/ }), "h");
  await user.click(within(editor).getByRole("button", { name: /Save/ }));
  expect(await screen.findByRole("dialog", { name: "Invite Minh Anh" })).toBeTruthy();
});

it("opens a read-only profile, then opens the existing editor only on request", async () => {
  const user = userEvent.setup();
  renderStudents();
  const studentButton = await screen.findByRole("button", { name: "Minh An" });
  const table = within(screen.getByRole("table", { name: "Class enrollments" }));
  expect(table.getAllByRole("columnheader").map(cell => cell.textContent)).toEqual([
    "Student", "Phone", "Start date", "End date", "Enrollment status", "Account access", "Actions",
  ]);
  const cells = within(studentButton.closest("tr")!).getAllByRole("cell");
  expect(cells.slice(1, 6).map(cell => cell.textContent?.trim())).toEqual([an.phone, "1 Jan 2026", "—", "Active", "Not linked"]);
  await user.type(screen.getByRole("searchbox", { name: "Search students" }), "090 123-4567");
  expect(table.getByRole("button", { name: "Minh An" })).toBeTruthy();
  await user.click(studentButton);
  const profile = await screen.findByRole("dialog", { name: "Student details" });
  expect(within(profile).getByText("Prefers morning sessions")).toBeTruthy();
  expect(within(profile).queryByRole("textbox")).toBeNull();
  await user.click(within(profile).getByRole("button", { name: "Edit student" }));
  expect(await screen.findByRole("dialog", { name: "Edit student" })).toBeTruthy();
});

it("creates a profile-level invite from the roster and keeps eligible classes visible", async () => {
  vi.mocked(invites.createInvitation).mockResolvedValue({
    token: "demo-token", recipientEmail: an.email!, expiresAt: "2027-01-10T00:00:00Z", classNames: ["Math", "English"],
  });
  const user = userEvent.setup();
  renderStudents();
  await user.click(await screen.findByRole("button", { name: "Invite to MeoDesk for Minh An" }));
  const dialog = await screen.findByRole("dialog", { name: "Invite Minh An" });
  expect(within(dialog).getByText(/eligible classes: Math, English/)).toBeTruthy();
  await user.click(await within(dialog).findByRole("button", { name: "Create invite link" }));
  expect(await within(dialog).findByRole("button", { name: "Copy link" })).toBeTruthy();
  expect(within(dialog).queryByRole("button", { name: "Send by email" })).toBeNull();
  expect(invites.createInvitation).toHaveBeenCalledWith(an.id, an.email);
  expect(enrollments.createEnrollment).not.toHaveBeenCalled();
});

it("enrolls an active student using the preselected class and reloads the roster", async () => {
  vi.mocked(enrollments.createEnrollment).mockResolvedValue({ ...current, studentId: binh.id });
  const user = userEvent.setup();
  renderStudents();
  await user.click(await screen.findByRole("button", { name: "Enroll student" }));
  const picker = await screen.findByRole("dialog", { name: "Enroll student" });
  const search = await within(picker).findByRole("combobox", { name: "Existing student" });
  expect(within(picker).queryByRole("listbox")).toBeNull();
  await user.type(search, "Archived learner");
  expect(await within(picker).findByText("No students match your search.")).toBeTruthy();
  await user.clear(search);
  await user.type(search, "Gia Binh");
  const option = await within(picker).findByRole("option", { name: /Gia Binh/ });
  await user.keyboard("{ArrowDown}");
  expect(search.getAttribute("aria-activedescendant")).toBe(option.id);
  await user.keyboard("{Enter}");
  expect(within(picker).queryByRole("listbox")).toBeNull();
  await user.click(within(picker).getByRole("button", { name: "Clear selection" }));
  expect((search as HTMLInputElement).value).toBe("");
  expect(within(picker).getByRole<HTMLButtonElement>("button", { name: "Continue" }).disabled).toBe(true);
  await user.type(search, "Gia Binh");
  await user.click(await within(picker).findByRole("option", { name: /Gia Binh/ }));
  await user.click(within(picker).getByRole("button", { name: "Continue" }));
  const form = await screen.findByRole("dialog", { name: "Enroll in a class" });
  expect(within(form).getByText("Enroll Gia Binh in Math.")).toBeTruthy();
  await user.click(await within(form).findByRole("button", { name: "Save" }));
  expect(enrollments.createEnrollment).toHaveBeenCalledWith(binh.id, {
    classId: cls.id, startsOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), endsOn: null,
  });
  expect(await screen.findByRole("table", { name: "Class enrollments" })).toBeTruthy();
});

it("creates a profile from the class and retries enrollment with the same student", async () => {
  const created = { ...binh, id: "chi", fullName: "Minh Chi", phone: "0902345678" };
  vi.mocked(students.createStudent).mockResolvedValue(created);
  vi.mocked(enrollments.createEnrollment).mockRejectedValueOnce(new Error("Try enrolling again."))
    .mockResolvedValueOnce({ ...current, studentId: created.id });
  const user = userEvent.setup();
  renderStudents();
  await user.click(await screen.findByRole("button", { name: "Enroll student" }));
  const picker = within(screen.getByRole("dialog", { name: "Enroll student" }));
  const create = picker.getByRole<HTMLButtonElement>("button", { name: "Create a new student profile" });
  await waitFor(() => expect(create.disabled).toBe(false));
  await user.click(create);

  const editor = within(screen.getByRole("dialog", { name: "Add student" }));
  await user.type(editor.getByLabelText("Full name *"), created.fullName);
  await user.type(editor.getByLabelText("Student phone"), created.phone!);
  await user.click(editor.getByRole("button", { name: "Save" }));
  const form = within(await screen.findByRole("dialog", { name: "Enroll in a class" }));
  expect(form.getByText("Enroll Minh Chi in Math.")).toBeTruthy();
  expect(students.createStudent).toHaveBeenCalledTimes(1);
  expect(enrollments.createEnrollment).not.toHaveBeenCalled();

  const enroll = form.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(enroll.disabled).toBe(false));
  await user.click(enroll);
  await form.findByText("Try enrolling again.");
  await user.click(enroll);
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Enroll in a class" })).toBeNull());
  expect(students.createStudent).toHaveBeenCalledTimes(1);
  expect(enrollments.createEnrollment).toHaveBeenCalledTimes(2);
  expect(enrollments.createEnrollment).toHaveBeenLastCalledWith(created.id, expect.objectContaining({ classId: cls.id }));
});

it("ends the selected enrollment through the existing date form", async () => {
  vi.mocked(enrollments.updateEnrollment).mockResolvedValue({ ...current, endsOn: "2026-12-30" });
  const user = userEvent.setup();
  renderStudents();
  await user.click(await screen.findByRole("button", { name: "Enrollment actions for Minh An" }));
  await user.click(screen.getByRole("menuitem", { name: "End enrollment" }));
  const form = await screen.findByRole("dialog", { name: "End enrollment" });
  expect(within(form).getByText(/will leave Math after the date below/)).toBeTruthy();
  await user.click(await within(form).findByRole("button", { name: "End enrollment" }));
  expect(enrollments.updateEnrollment).toHaveBeenCalledWith(current.id, {
    classId: cls.id, startsOn: current.startsOn, endsOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
  });
});
