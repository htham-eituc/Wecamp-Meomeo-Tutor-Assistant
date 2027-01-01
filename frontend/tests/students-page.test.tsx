import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { StudentFormDialog } from "../src/features/students/student-form-dialog";
import * as enrollmentService from "../src/features/students/enrollment-service";
import * as invitationService from "../src/features/students/invitation-service";
import * as studentService from "../src/features/students/student-service";
import type { Student } from "../src/features/students/student-service";
import { StudentsPage } from "../src/pages/tutor/students";
import { ApiError } from "../src/services/api";

vi.mock("../src/features/students/student-service");
vi.mock("../src/features/students/enrollment-service");
vi.mock("../src/features/students/invitation-service");

function student(id: string, fullName: string, phone: string | null = "0901234567"): Student {
  return {
    id, fullName, phone, email: null, parentName: null, parentPhone: null, parentEmail: null,
    notes: null, status: "ACTIVE", linked: false, correctionNote: null, inviteState: "none", canInvite: false,
  };
}

describe("StudentFormDialog", () => {
  afterEach(cleanup);

  it("asks for a phone, shows the email field, and focuses the first field to fix", async () => {
    const onSave = vi.fn();
    render(<StudentFormDialog student={null} existing={[]} onSave={onSave} onClose={() => undefined} />);
    const user = userEvent.setup();

    expect(screen.getByLabelText("Student email")).toBeTruthy();
    await user.type(screen.getByLabelText("Full name *"), "Minh Anh");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getAllByText(/at least one phone number/i).length).toBeGreaterThan(0);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Student phone")));
  });

  it("saves with only a parent phone and sends the student email", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<StudentFormDialog student={null} existing={[]} onSave={onSave} onClose={() => undefined} />);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Full name *"), "Minh Anh");
    await user.type(screen.getByLabelText("Student email"), "minhanh@example.com");
    await user.type(screen.getByLabelText("Parent phone"), "0912 345 678");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ email: "minhanh@example.com", phone: null, parentPhone: "0912 345 678" }),
      ),
    );
  });

  it("warns about a same-name student when editing someone else, not the student themselves", () => {
    const lan = student("1", "Lan An");
    const other = student("2", "Lan An");
    const { unmount } = render(
      <StudentFormDialog student={lan} existing={[lan]} onSave={vi.fn()} onClose={() => undefined} />,
    );
    expect(screen.queryByText(/already exists/i)).toBeNull();
    unmount();

    render(<StudentFormDialog student={lan} existing={[lan, other]} onSave={vi.fn()} onClose={() => undefined} />);
    expect(screen.getByText(/already exists/i)).toBeTruthy();
  });
  it("shows the server's per-field messages under the fields and focuses the first one", async () => {
    const onSave = vi.fn().mockRejectedValue(
      new ApiError(400, "Invalid input.", {
        code: "VALIDATION_ERROR",
        fields: { parentEmail: "This email is already used by another student.", unknownField: "ignored" },
      }),
    );
    render(<StudentFormDialog student={null} existing={[]} onSave={onSave} onClose={() => undefined} />);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Full name *"), "Minh Anh");
    await user.type(screen.getByLabelText("Student phone"), "0901234567");
    await user.type(screen.getByLabelText("Parent email"), "p@example.com");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("This email is already used by another student.")).toBeTruthy();
    expect(screen.queryByText(/check your connection/i)).toBeNull();
    expect(screen.queryByText("ignored")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Parent email")));
  });

  it("shows the server's message for a rejected save, and the connection hint only when the request failed", async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(409, "This student was changed by someone else."))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<StudentFormDialog student={null} existing={[]} onSave={onSave} onClose={() => undefined} />);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Full name *"), "Minh Anh");
    await user.type(screen.getByLabelText("Student phone"), "0901234567");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("This student was changed by someone else.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/check your connection/i)).toBeTruthy();
  });
});

describe("StudentsPage list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }) as never;
  });
  afterEach(cleanup);

  it("shows the student filters and table headings before any rows are available", async () => {
    let finish!: (rows: Student[]) => void;
    vi.mocked(studentService.listStudents).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    render(<StudentsPage />);
    const table = screen.getByRole("table", { name: "Students" });
  expect(within(table).getByRole("columnheader", { name: "Phone" })).toBeTruthy();
    expect(within(table).getByRole("columnheader", { name: "Account access" })).toBeTruthy();
    expect(within(table).getByRole("status").textContent).toBe("Loading students…");
    expect(screen.queryByText("No students yet")).toBeNull();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search students" }), "An");
    finish([student("1", "Minh An"), student("2", "Huy")]);

    expect(await within(table).findByRole("button", { name: "Minh An" })).toBeTruthy();
    expect(within(table).queryByRole("button", { name: "Huy" })).toBeNull();
    expect(within(table).queryByRole("status")).toBeNull();
  });

  it("ranks exact above partial matches and filters unrelated names before sorting", async () => {
    vi.mocked(studentService.listStudents).mockResolvedValue([
      student("1", "Linh An"), student("2", "Minh Anh", "0901000000"), student("3", "Minh An", "0903000000"),
    ]);
    render(<StudentsPage />);
    const user = userEvent.setup();
    const input = await screen.findByLabelText("Search students");
    await user.type(input, "Minh");
    expect(screen.queryByText("Linh An")).toBeNull();
    expect(screen.getByText("Minh An")).toBeTruthy();
    await user.type(input, " An");
    const rows = () => screen.getAllByRole("row").slice(1);
    expect(within(rows()[0]).getByText("Minh An")).toBeTruthy();
    expect(within(rows()[1]).getByText("Minh Anh")).toBeTruthy();
    expect(rows()).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Student" }));
    expect(screen.getByRole("columnheader", { name: "Student" }).getAttribute("aria-sort")).toBe("ascending");
    await user.click(screen.getByRole("button", { name: "Student" }));
    expect(within(rows()[0]).getByText("Minh Anh")).toBeTruthy();
  });

  it("combines student status with fuzzy search and preserves the query on reset", async () => {
    vi.mocked(studentService.listStudents).mockResolvedValue([
      student("1", "Minh An"), { ...student("2", "Minh Anh"), status: "ARCHIVED", linked: true },
    ]);
    render(<StudentsPage />);
    const user = userEvent.setup();
    const input = await screen.findByLabelText("Search students");
    await user.type(input, "minhh");
    await user.selectOptions(screen.getByLabelText("Student status"), "ARCHIVED");
    expect(screen.getByText("Minh Anh")).toBeTruthy();
    expect(screen.queryByText("Minh An")).toBeNull();
    await user.selectOptions(screen.getByLabelText("Account access"), "linked");
    expect(screen.getByText("Minh Anh")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(screen.getByText("Minh An")).toBeTruthy();
    expect(screen.getByDisplayValue("minhh")).toBeTruthy();
  });

  it("opens a read-only student profile before editing", async () => {
    vi.mocked(studentService.listStudents).mockResolvedValue([{
      ...student("1", "Minh An"), notes: "Prefers mornings.", parentName: "Parent Lan", parentPhone: "0901000000",
    }]);
    render(<StudentsPage />);
    const user = userEvent.setup();
    const name = await screen.findByRole("button", { name: "Minh An" });
    const table = screen.getByRole("table", { name: "Students" });
    expect(within(table).queryByText("Parent Lan")).toBeNull();
    expect(within(table).getByRole("cell", { name: "0901234567" })).toBeTruthy();
    expect(within(table).queryByText("0901000000")).toBeNull();
    expect(within(table).queryByRole("button", { name: "Edit Minh An" })).toBeNull();
    await user.click(name);
    const drawer = screen.getByRole("dialog", { name: "Student details" });
    expect(within(drawer).getByText("Prefers mornings.")).toBeTruthy();
    expect(within(drawer).getByText("Parent Lan")).toBeTruthy();
    expect(within(drawer).getByText("0901000000")).toBeTruthy();
    expect(within(drawer).queryByLabelText("Full name *")).toBeNull();
    await user.click(within(drawer).getByRole("button", { name: "Edit student" }));
    expect(await screen.findByLabelText("Full name *")).toBeTruthy();
  });

  it("invites eligible students from the directory and refreshes their account access", async () => {
    const an = { ...student("1", "Minh An"), canInvite: true, email: "an@example.com" };
    const lan = { ...student("2", "Lan"), linked: true };
    const binh = { ...student("3", "Binh"), canInvite: true, status: "ARCHIVED" as const };
    const mai = student("4", "Mai");
    vi.mocked(studentService.listStudents).mockResolvedValueOnce([an, lan, binh, mai])
      .mockResolvedValue([{ ...an, inviteState: "pending" }, lan, binh, mai]);
    vi.mocked(enrollmentService.listEnrollments).mockResolvedValue(["Math", "English", "History"].map((className, index) => ({
      id: String(index), studentId: "1", classId: String(index), className, startsOn: "2000-01-01",
      endsOn: className === "History" ? "2000-01-02" : null,
    })));
    vi.mocked(invitationService.getInviteStatus).mockResolvedValue({ linked: false, state: "none", invitation: null });
    vi.mocked(invitationService.createInvitation).mockResolvedValue({
      token: "new-link", recipientEmail: an.email, expiresAt: "2099-01-01T00:00:00Z", classNames: ["Math", "English"],
    });
    vi.mocked(invitationService.invitationUrl).mockReturnValue("https://example.test/invite/new-link");

    render(<StudentsPage />);
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText("Student status"), "");
    expect(screen.getAllByRole("button", { name: /^Invite to MeoDesk for/ })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Invite to MeoDesk for Minh An" }));
    const invite = await screen.findByRole("dialog", { name: "Invite Minh An" });
    expect(within(invite).getByText(/Math, English/)).toBeTruthy();
    expect(within(invite).queryByText(/History/)).toBeNull();
    await user.click(await within(invite).findByRole("button", { name: "Create invite link" }));
    expect(invitationService.createInvitation).toHaveBeenCalledWith(an.id, an.email);
    expect(await within(invite).findByRole("button", { name: "Copy link" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await screen.findByRole("button", { name: "Create new link for Minh An" });
    await user.selectOptions(screen.getByLabelText("Account access"), "pending");
    expect(screen.queryByRole("button", { name: "Lan" })).toBeNull();
    expect(within(screen.getByRole("table", { name: "Students" })).getByText("Invite pending")).toBeTruthy();
  });

  it("opens the read-only details for a student chosen in global search", async () => {
    vi.mocked(studentService.listStudents).mockResolvedValue([student("1", "Minh An")]);
    render(<StudentsPage initialStudentId="1" />);
    expect(await screen.findByRole("dialog", { name: "Student details" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Edit student" })).toBeNull();
  });

  it("sorts by given name", async () => {
    vi.mocked(studentService.listStudents).mockResolvedValue([
      student("1", "Trần Văn Bình"), student("2", "Nguyễn Minh Anh"), student("3", "Phạm Thị Cúc"),
    ]);
    render(<StudentsPage />);
    await screen.findByText("Nguyễn Minh Anh");
    // The avatar adds initials to the cell text, so match on the name each row ends with.
    const cells = screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[0].textContent ?? "");
    const order = ["Nguyễn Minh Anh", "Trần Văn Bình", "Phạm Thị Cúc"].map((name) =>
      cells.findIndex((text) => text.endsWith(name)),
    );
    expect(order).toEqual([0, 1, 2]);
  });

  it("finds a phone number typed without spaces, and pages long lists", async () => {
    const many = Array.from({ length: 25 }, (_, i) => student(`s${i}`, `Học Sinh ${String.fromCharCode(65 + i)}`));
    many[3] = student("s3", "Học Sinh Đặc Biệt", "0901 555 666");
    vi.mocked(studentService.listStudents).mockResolvedValue(many);
    render(<StudentsPage />);
    const user = userEvent.setup();

    await screen.findByLabelText("Search students");
    expect(await screen.findByRole("navigation", { name: "Students pages" })).toBeTruthy();
    expect(screen.getAllByRole("row").length - 1).toBe(20);

    const search = screen.getByLabelText("Search students");
    await user.type(search, "dac biet");
    expect(screen.getAllByRole("row").length - 1).toBe(1);
    await user.clear(search);
    await user.type(search, "dac beit");
    expect(screen.getAllByRole("row").length - 1).toBe(1);
    await user.clear(search);
    await user.type(search, "0901555666");
    await waitFor(() => expect(screen.getAllByRole("row").length - 1).toBe(1));
    expect(screen.getByText("Học Sinh Đặc Biệt")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Students pages" })).toBeNull();
  });

});
