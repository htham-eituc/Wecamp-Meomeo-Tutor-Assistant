import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { StudentFormDialog } from "../src/features/students/student-form-dialog";
import * as studentService from "../src/features/students/student-service";
import type { Student } from "../src/features/students/student-service";
import { StudentsPage } from "../src/pages/tutor/students";
import { ApiError } from "../src/services/api";

vi.mock("../src/features/students/student-service");

function student(id: string, fullName: string, phone: string | null = "0901234567"): Student {
  return {
    id, fullName, phone, email: null, parentName: null, parentPhone: null, parentEmail: null,
    notes: null, status: "ACTIVE", linked: false, correctionNote: null,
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

  it("ranks Minh An ahead of partial and fuzzy matches until a column is sorted", async () => {
    vi.mocked(studentService.listStudents).mockResolvedValue([
      student("1", "Linh An"), student("2", "Minh Anh"), student("3", "Minh An"),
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
    expect(within(rows()[2]).getByText("Linh An")).toBeTruthy();
    await user.click(within(screen.getAllByRole("columnheader")[0]).getByRole("button"));
    expect(within(rows()[0]).getByText("Linh An")).toBeTruthy();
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
    expect(screen.queryByLabelText("Account link")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(screen.getByText("Minh An")).toBeTruthy();
    expect(screen.getByDisplayValue("minhh")).toBeTruthy();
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

  it("sorts by a column when its header is clicked, and flips on a second click", async () => {
    vi.mocked(studentService.listStudents).mockResolvedValue([
      { ...student("1", "Trần Văn Bình", "0903000000"), parentName: "Cúc" },
      { ...student("2", "Nguyễn Minh Anh", "0901000000"), parentName: null },
      { ...student("3", "Phạm Thị Cúc", "0902000000"), parentName: "An" },
    ]);
    render(<StudentsPage />);
    const user = userEvent.setup();
    await screen.findByText("Nguyễn Minh Anh");

    const firstNames = () =>
      screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[1].textContent);

    await user.click(screen.getByRole("button", { name: "Phone" }));
    expect(firstNames()).toEqual(["0901000000", "0902000000", "0903000000"]);
    expect(screen.getByRole("columnheader", { name: "Phone" }).getAttribute("aria-sort")).toBe("ascending");

    await user.click(screen.getByRole("button", { name: "Phone" }));
    expect(firstNames()).toEqual(["0903000000", "0902000000", "0901000000"]);

    // Empty values stay at the bottom whichever way the column is sorted.
    await user.click(screen.getByRole("button", { name: "Parent" }));
    const parents = () =>
      screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[2].textContent);
    expect(parents()).toEqual(["An", "Cúc", "—"]);
    await user.click(screen.getByRole("button", { name: "Parent" }));
    expect(parents()).toEqual(["Cúc", "An", "—"]);
  });
});
