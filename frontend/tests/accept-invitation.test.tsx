import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "./test-utils";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { homeFor, useAuth } from "../src/auth/auth-context";
import { forgetInvite, pendingInvite } from "../src/auth/pending-invite";
import * as service from "../src/features/students/invitation-service";
import { AcceptInvitationPage } from "../src/pages/invite/accept-invitation";

vi.mock("../src/auth/auth-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/auth/auth-context")>()),
  useAuth: vi.fn(),
}));
vi.mock("../src/features/students/invitation-service");

const view = {
  studentName: "Minh Anh",
  tutorName: "Gia sư Quinn",
  classNames: ["Toán 9", "English 7"],
  expiresAt: "2026-12-26T00:00:00.000Z",
};

function signedIn(role: "STUDENT" | "TUTOR" | null) {
  vi.mocked(useAuth).mockReturnValue({
    profile: role ? { id: "u1", fullName: "Lan", role } : null,
    session: role ? ({ user: { id: "u1" } } as never) : null,
    loading: false,
    error: "",
    initialized: true,
    needsOnboarding: false,
    recovering: false,
    callbackFailure: "",
    retry: vi.fn(),
    signOut: vi.fn(),
  });
}

function renderPage() {
  render(
    <MemoryRouter initialEntries={["/invite/tok-123"]}>
      <Routes>
        <Route path="invite/:token" element={<AcceptInvitationPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  forgetInvite();
  vi.mocked(service.openInvitation).mockResolvedValue({ state: "valid", invitation: view });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  forgetInvite();
});

describe("AcceptInvitationPage", () => {
  it("asks a signed-out visitor to sign in, remembers the link, and does not open the invitation", async () => {
    signedIn(null);
    renderPage();

    expect(await screen.findByText("Sign in to review this invitation")).toBeTruthy();
    expect(pendingInvite()).toBe("/invite/tok-123");
    expect(service.openInvitation).not.toHaveBeenCalled();
    expect(service.acceptInvitation).not.toHaveBeenCalled();
  });

  it("sends a student who signs in from an invitation back to it, and forgets it once opened", async () => {
    signedIn(null);
    renderPage();
    await screen.findByText("Sign in to review this invitation");
    expect(homeFor("STUDENT")).toBe("/invite/tok-123");
    expect(homeFor("TUTOR")).toBe("/tutor/dashboard");
    cleanup();

    signedIn("STUDENT");
    renderPage();
    await screen.findByRole("heading", { name: /Connect to Gia sư Quinn/ });
    expect(homeFor("STUDENT")).toBe("/student/schedule");
  });

  it("turns a tutor away without opening the invitation", async () => {
    signedIn("TUTOR");
    renderPage();

    expect(await screen.findByText("This invitation is for a student account")).toBeTruthy();
    expect(service.openInvitation).not.toHaveBeenCalled();
  });

  it("shows every class the link covers, and accepts only when the student presses Accept", async () => {
    signedIn("STUDENT");
    vi.mocked(service.acceptInvitation).mockResolvedValue({ state: "accepted", invitation: view });
    renderPage();

    expect(await screen.findByText("Toán 9, English 7")).toBeTruthy();
    expect(service.acceptInvitation).not.toHaveBeenCalled();

    await userEvent.setup().click(screen.getByRole("button", { name: "Accept invitation" }));
    expect(await screen.findByText(/You are linked to Toán 9, English 7/)).toBeTruthy();
    expect(service.acceptInvitation).toHaveBeenCalledWith("tok-123");
  });

  it("shows the server's reason when accepting fails", async () => {
    signedIn("STUDENT");
    vi.mocked(service.acceptInvitation).mockRejectedValue(new Error("This invitation has expired."));
    renderPage();

    await userEvent.setup().click(await screen.findByRole("button", { name: "Accept invitation" }));
    expect(await screen.findByText("This invitation has expired.")).toBeTruthy();
  });

  it("sends a correction request with the student's note", async () => {
    signedIn("STUDENT");
    vi.mocked(service.requestCorrection).mockResolvedValue("correction-requested");
    renderPage();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Request correction" }));
    await user.click(screen.getByRole("button", { name: "Send to tutor" }));
    expect(await screen.findByText("Tell your tutor what needs fixing.")).toBeTruthy();
    expect(service.requestCorrection).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/What needs to be fixed/), "A class is missing");
    await user.click(screen.getByRole("button", { name: "Send to tutor" }));
    await waitFor(() => expect(service.requestCorrection).toHaveBeenCalledWith("tok-123", "A class is missing"));
    expect(await screen.findByText("Your tutor has been asked to fix this")).toBeTruthy();
  });

  it.each([
    ["email-mismatch", "This invitation was sent to another email"],
    ["account-conflict", "Your account is already linked to another profile"],
    ["expired", "This invitation has expired"],
    ["revoked", "This link was replaced"],
    ["already-linked", "This profile is already linked"],
    ["not-found", "Invitation not found"],
  ] as const)("explains the %s state without offering Accept", async (state, title) => {
    signedIn("STUDENT");
    vi.mocked(service.openInvitation).mockResolvedValue({ state, invitation: state === "not-found" ? null : view });
    renderPage();

    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept invitation" })).toBeNull();
  });
});
