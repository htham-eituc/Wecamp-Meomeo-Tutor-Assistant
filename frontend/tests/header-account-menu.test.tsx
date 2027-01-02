import { appearanceStore } from "../src/stores/appearance-store";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "./test-utils";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

import { useAuth, type Profile } from "../src/auth/auth-context";
import { Header } from "../src/components/layout/header";
import { Sidebar } from "../src/components/layout/sidebar";
import { tutorNavItems } from "../src/components/layout/nav-items";

vi.mock("../src/auth/auth-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/auth/auth-context")>()),
  useAuth: vi.fn(),
}));

const navigate = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => navigate,
}));

const TUTOR: Profile = {
  id: "u1", fullName: "Gia sư Quinn", role: "TUTOR",
  avatarPath: null, bio: null, credentialSummary: null, timeZone: "Asia/Ho_Chi_Minh",
};

const signOut = vi.fn();

function renderHeader(at = "/tutor/classes") {
  vi.mocked(useAuth).mockReturnValue({ profile: TUTOR, signOut } as unknown as ReturnType<typeof useAuth>);
  return render(<MemoryRouter initialEntries={[at]}><Header /></MemoryRouter>);
}

beforeEach(() => {
  vi.clearAllMocks();
  signOut.mockResolvedValue(undefined);
  localStorage.removeItem("meodesk-theme-choice");
  void appearanceStore.persist.rehydrate();
  document.documentElement.dataset.theme = "light";
});
afterEach(cleanup);

it("hides the account actions until the picture is clicked", async () => {
  renderHeader();
  expect(screen.queryByRole("menuitem", { name: "Sign out" })).toBeNull();

  const trigger = screen.getByRole("button", { name: "Account menu for Gia sư Quinn" });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(trigger.getAttribute("aria-haspopup")).toBe("menu");

  await userEvent.setup().click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  // aria-controls must point at the menu that actually opened.
  expect(document.getElementById(trigger.getAttribute("aria-controls")!)).toBeTruthy();
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Dark mode", "Settings", "Sign out",
  ]);
  const settingsIcon = screen.getByRole("menuitem", { name: "Settings" }).querySelector("svg");
  expect(settingsIcon?.querySelector("circle")).toBeTruthy();
  expect(settingsIcon?.querySelector("path")?.getAttribute("d")).toContain("M9.5 2.5");
});

it("toggles the theme from the account menu and sends students to their own settings", async () => {
  const user = userEvent.setup();
  renderHeader("/tutor/classes");
  await user.click(screen.getByRole("button", { name: /Account menu/ }));
  await user.click(screen.getByRole("menuitem", { name: "Dark mode" }));
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(localStorage.getItem("meodesk-theme-choice")).toBe("dark");
  await user.click(screen.getByRole("button", { name: /Account menu/ }));
  await user.click(screen.getByRole("menuitem", { name: "Light mode" }));
  expect(document.documentElement.dataset.theme).toBe("light");

  cleanup();
  renderHeader("/student/schedule");
  await user.click(screen.getByRole("button", { name: /Account menu/ }));
  await user.click(screen.getByRole("menuitem", { name: "Settings" }));
  expect(navigate).toHaveBeenCalledWith("/student/settings");
});

it("signs out from the menu and reports a failure", async () => {
  const user = userEvent.setup();
  renderHeader();
  await user.click(screen.getByRole("button", { name: /Account menu/ }));
  await user.click(screen.getByRole("menuitem", { name: "Sign out" }));
  expect(signOut).toHaveBeenCalled();

  signOut.mockRejectedValueOnce(new Error("Network is down."));
  await user.click(screen.getByRole("button", { name: /Account menu/ }));
  await user.click(screen.getByRole("menuitem", { name: "Sign out" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Network is down.");
});

it("does not show a standalone Sign out button", () => {
  renderHeader();
  expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
});

it("no longer offers Settings in the sidebar", () => {
  render(
    <MemoryRouter>
      <Sidebar items={tutorNavItems} isOpen onClose={() => {}} />
    </MemoryRouter>,
  );
  expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  expect(screen.getByRole("link", { name: "Classes" })).toBeTruthy();
});
