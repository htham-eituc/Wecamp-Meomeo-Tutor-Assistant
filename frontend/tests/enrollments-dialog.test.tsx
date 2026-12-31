import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import * as enrollmentService from "../src/features/students/enrollment-service";
import { EnrollmentsDialog } from "../src/features/students/enrollments-dialog";
import * as invitationService from "../src/features/students/invitation-service";
import type { Student } from "../src/features/students/student-service";

vi.mock("../src/features/students/enrollment-service");
vi.mock("../src/features/students/invitation-service");

const student: Student = {
  id: "s1",
  fullName: "Minh Anh",
  phone: null,
  email: null,
  parentName: null,
  parentPhone: null,
  parentEmail: null,
  notes: null,
  status: "ACTIVE",
  linked: false,
  correctionNote: null,
};

const iso = (offsetDays: number) => new Date(Date.now() + 7 * 3600000 + offsetDays * 86400000).toISOString().slice(0, 10);

function enrollment(id: string, className: string, startsOn: string, endsOn: string | null) {
  return { id, studentId: "s1", classId: `c-${id}`, className, startsOn, endsOn };
}

function setup(enrollments: ReturnType<typeof enrollment>[]) {
  vi.mocked(enrollmentService.listClassOptions).mockResolvedValue([]);
  vi.mocked(enrollmentService.listEnrollments).mockResolvedValue(enrollments);
  vi.mocked(invitationService.getInviteSummary).mockResolvedValue({ linked: false, state: "none" } as never);
  render(<EnrollmentsDialog student={student} onClose={() => undefined} />);
}

describe("EnrollmentsDialog", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([true, false])("only cancelled future enrollment allows another start today (cancelled=%s)", async cancelled => {
    const row = { ...enrollment("1", "Math", iso(cancelled ? 2 : -5), cancelled ? null : iso(0)),
      cancelledAt: cancelled ? new Date().toISOString() : null,
      participationEndsAt: cancelled ? null : new Date().toISOString() };
    vi.mocked(enrollmentService.listClassOptions).mockResolvedValue([{ id: row.classId, name: "Math" }]);
    vi.mocked(enrollmentService.listEnrollments).mockResolvedValue([row]);
    vi.mocked(enrollmentService.createEnrollment).mockResolvedValue(enrollment("2", "Math", iso(0), null));
    vi.mocked(invitationService.getInviteSummary).mockResolvedValue({ linked: false, state: "none" } as never);
    render(<EnrollmentsDialog student={student} onClose={() => undefined} />);
    const user = userEvent.setup();
    expect(await screen.findByText(cancelled ? "Cancelled" : "Ended")).toBeTruthy();
    expect(screen.queryByText("Edit dates")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Enroll in a class" }));
    await user.selectOptions(screen.getByRole("combobox"), row.classId);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(enrollmentService.createEnrollment).toHaveBeenCalledTimes(cancelled ? 1 : 0);
    if (!cancelled) expect(await screen.findByText(/already enrolled/)).toBeTruthy();
  });
  afterEach(cleanup);

  it("lets the tutor end an enrollment early while its end date is still ahead", async () => {
    setup([enrollment("1", "Toán 9", iso(-30), iso(30))]);
    expect(await screen.findByRole("button", { name: "End enrollment in Toán 9" })).toBeTruthy();
  });

  it("shows no End button once the end date has passed", async () => {
    setup([enrollment("2", "English 7", iso(-60), iso(-5))]);
    await screen.findByText("English 7");
    expect(screen.queryByRole("button", { name: /End enrollment in/ })).toBeNull();
  });

  it("names the class on each action button for screen readers", async () => {
    setup([enrollment("1", "Toán 9", iso(-30), null)]);
    expect(await screen.findByRole("button", { name: "Edit dates for Toán 9" })).toBeTruthy();
  });

  it("can remove the end date while editing, reopening the enrollment", async () => {
    vi.mocked(enrollmentService.updateEnrollment).mockImplementation(async (id, input) => ({
      ...enrollment("2", "English 7", input.startsOn, input.endsOn),
      id,
    }));
    setup([enrollment("2", "English 7", iso(-60), iso(-5))]);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Edit dates for English 7" }));
    await user.click(screen.getByRole("button", { name: "Remove end date" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(enrollmentService.updateEnrollment).toHaveBeenCalledWith("2", expect.objectContaining({ endsOn: null })),
    );
  });

  it("can set an end date when enrolling a student in a fixed-length course", async () => {
    vi.mocked(enrollmentService.listClassOptions).mockResolvedValue([{ id: "c-9", name: "IELTS" }]);
    vi.mocked(enrollmentService.listEnrollments).mockResolvedValue([]);
    vi.mocked(invitationService.getInviteSummary).mockResolvedValue({ linked: false, state: "none" } as never);
    render(<EnrollmentsDialog student={student} onClose={() => undefined} />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Enroll in a class" }));
    expect(screen.getByRole("button", { name: "Set an end date" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Set an end date" }));
    expect(screen.getByRole("button", { name: "Remove end date" })).toBeTruthy();
  });
});
