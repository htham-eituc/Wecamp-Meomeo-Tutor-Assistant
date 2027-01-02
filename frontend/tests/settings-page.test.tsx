import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "./test-utils";
import userEvent from "@testing-library/user-event";

import { SettingsPage } from "../src/pages/tutor/settings";

vi.mock("../src/features/profile/profile-form", () => ({
  ProfileForm: () => <div>Profile form content</div>,
}));
vi.mock("../src/components/common/change-password", () => ({
  ChangePassword: () => <div>Password form content</div>,
}));
vi.mock("../src/auth/auth-context", async importOriginal => ({ ...await importOriginal<typeof import("../src/auth/auth-context")>(),
  useAuth: () => ({ profile: { role: "TUTOR" } }),
}));

afterEach(cleanup);

it("shows the profile section by default and exposes the settings sections", () => {
  render(<SettingsPage />);

  expect(screen.getByRole("navigation", { name: "Settings sections" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Manage profile" }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByText("Profile form content")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Privacy" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Password" })).toBeTruthy();
});

it("switches the settings content when a sidebar item is selected", async () => {
  const user = userEvent.setup();
  render(<SettingsPage />);

  await user.click(screen.getByRole("button", { name: "Privacy" }));
  expect(screen.getByRole("button", { name: "Privacy" }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByText("Privacy settings will be available here in a future update.")).toBeTruthy();
  expect(screen.getByText("Multi-factor authentication")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Password" }));
  expect(screen.getByRole("button", { name: "Password" }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByText("Password form content")).toBeTruthy();
});
