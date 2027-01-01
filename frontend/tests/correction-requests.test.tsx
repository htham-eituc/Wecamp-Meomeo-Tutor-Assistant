import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import * as enrollmentService from "../src/features/students/enrollment-service";
import * as invitationService from "../src/features/students/invitation-service";
import * as studentService from "../src/features/students/student-service";
import type { Student } from "../src/features/students/student-service";
import { StudentsPage } from "../src/pages/tutor/students";

vi.mock("../src/features/students/student-service");
vi.mock("../src/features/students/enrollment-service");
vi.mock("../src/features/students/invitation-service");

const NOTE = "Em học lớp Toán 8, không phải Toán 9.";

function student(
  id: string,
  fullName: string,
  correctionNote: string | null,
  status: Student["status"] = "ACTIVE",
): Student {
  return {
    id, fullName, phone: "0901234567", email: null, parentName: null, parentPhone: null, parentEmail: null,
    notes: null, status, linked: false, correctionNote, inviteState: correctionNote ? "correction-requested" : "none", canInvite: false,
  };
}

afterEach(cleanup);

it("shows the student's message on the Students page until a new invite settles it", async () => {
  vi.mocked(studentService.listStudents)
    .mockResolvedValueOnce([
      { ...student("1", "Minh Anh", NOTE), canInvite: true },
      student("2", "Lan", null),
      student("3", "Bình", "Old request", "ARCHIVED"),
    ])
    .mockResolvedValue([student("1", "Minh Anh", null), student("2", "Lan", null)]);
  vi.mocked(enrollmentService.listEnrollments).mockResolvedValue([{
    id: "enrollment", studentId: "1", classId: "math", className: "Toán 8", startsOn: "2000-01-01", endsOn: null,
  }]);
  vi.mocked(invitationService.getInviteStatus).mockResolvedValue({
    linked: false,
    state: "correction-requested",
    invitation: { correctionNote: NOTE, recipientEmail: "minhanh@example.test", expiresAt: "2099-01-01T00:00:00Z" },
  });
  vi.mocked(invitationService.createInvitation).mockResolvedValue({
    token: "new-token", recipientEmail: "minhanh@example.test", expiresAt: "2099-01-01T00:00:00Z", classNames: ["Toán 8"],
  });
  vi.mocked(invitationService.invitationUrl).mockReturnValue("https://example.test/invite/new-token");
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }) as never;
  const user = userEvent.setup();
  render(<StudentsPage />);

  expect(await screen.findByText("1 student asked for a correction")).toBeTruthy();
  expect(screen.getByText(new RegExp(NOTE))).toBeTruthy();
  expect(screen.getByText("Correction requested", { selector: "td span" })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Review Minh Anh's request" }));
  expect(await screen.findByText("The student asked for a correction")).toBeTruthy();
  // The tutor can fix the student first, and comes back to the invitation either way.
  await user.click(screen.getByRole("button", { name: "Edit student" }));
  await user.click(within(await screen.findByRole("dialog", { name: "Edit student" })).getByRole("button", { name: "Cancel" }));
  await user.click(await screen.findByRole("button", { name: "Create a new link" }));
  expect(await screen.findByRole("button", { name: "Copy link" })).toBeTruthy();

  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByText("1 student asked for a correction")).toBeNull());
});
