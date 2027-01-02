import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "./test-utils";
import { MemoryRouter } from "react-router-dom";

import { useAuth } from "../src/auth/auth-context";
import { studentNavItems, tutorNavItems } from "../src/components/layout/nav-items";
import { StudentMessagesPage } from "../src/pages/student/messages";
import { MessagesPage } from "../src/pages/tutor/messages";

vi.mock("../src/auth/auth-context", async importOriginal => ({ ...await importOriginal<typeof import("../src/auth/auth-context")>(), useAuth: vi.fn() }));

afterEach(cleanup);

function signIn(role: "TUTOR" | "STUDENT", id: string) {
  vi.mocked(useAuth).mockReturnValue({ profile: { id, fullName: "Test User", role } } as unknown as ReturnType<typeof useAuth>);
}

function stubMatchMedia() {
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

it("renders the shared screen for a tutor, with New chat", async () => {
  stubMatchMedia();
  signIn("TUTOR", "page-tutor");
  render(<MemoryRouter><MessagesPage /></MemoryRouter>);
  expect(await screen.findByRole("list", { name: "Conversations" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "New chat" })).toBeTruthy();
});

it("renders the same screen for a student, without New chat", async () => {
  stubMatchMedia();
  signIn("STUDENT", "page-student");
  render(<MemoryRouter><StudentMessagesPage /></MemoryRouter>);
  expect(await screen.findByRole("list", { name: "Conversations" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
});

it("has a Messages item in both navigations", () => {
  expect(tutorNavItems.some((item) => item.to === "/tutor/messages")).toBe(true);
  expect(studentNavItems.some((item) => item.to === "/student/messages")).toBe(true);
});
