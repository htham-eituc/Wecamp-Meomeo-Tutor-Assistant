import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "./test-utils";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { useAuth } from "../src/auth/auth-context";
import { OnboardingPage } from "../src/pages/auth/onboarding";

const auth = vi.hoisted(() => ({ updateUser: vi.fn(), signOut: vi.fn() }));
vi.mock("../src/lib/supabase", () => ({ authClient: () => ({ auth }) }));
vi.mock("../src/auth/auth-context", async (original) => ({
  ...await original<typeof import("../src/auth/auth-context")>(), useAuth: vi.fn(),
}));
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(useAuth).mockReturnValue({
    session: { user: { id: "new-user", user_metadata: { full_name: "New User" } } },
    profile: null, loading: false, recovering: false, needsOnboarding: true,
    error: "", retry: vi.fn(), signOut: auth.signOut,
  } as unknown as ReturnType<typeof useAuth>);
});
afterEach(cleanup);

async function setup() {
  render(<MemoryRouter><OnboardingPage /></MemoryRouter>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("radio", { name: /^Student/ }));
  return { user, save: screen.getByRole("button", { name: "Continue to my workspace" }), switchAccount: screen.getByRole("button", { name: "Use a different account" }) };
}

it("only animates Continue while saving and prevents concurrent sign-out", async () => {
  auth.updateUser.mockReturnValue(new Promise(() => {}));
  const { user, save, switchAccount } = await setup();
  await user.click(save);
  expect(save.getAttribute("aria-busy")).toBe("true");
  expect(switchAccount.getAttribute("aria-busy")).toBeNull();
  expect(switchAccount.querySelector(".pw-spinner")).toBeNull();
  expect(switchAccount).toHaveProperty("disabled", false);
  await user.click(switchAccount);
  expect(auth.signOut).not.toHaveBeenCalled();
});

it("only animates account switching while signing out and prevents concurrent saving", async () => {
  auth.signOut.mockReturnValue(new Promise(() => {}));
  const { user, save, switchAccount } = await setup();
  await user.click(switchAccount);
  expect(switchAccount.getAttribute("aria-busy")).toBe("true");
  expect(save.getAttribute("aria-busy")).toBeNull();
  expect(save.querySelector(".pw-spinner")).toBeNull();
  expect(save).toHaveProperty("disabled", false);
  await user.click(save);
  expect(auth.updateUser).not.toHaveBeenCalled();
});

it("clears account-switch loading and shows errors when sign-out fails", async () => {
  auth.signOut.mockRejectedValue(new Error("Unable to sign out"));
  const { user, save, switchAccount } = await setup();
  await user.click(switchAccount);
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Unable to sign out");
  expect(switchAccount).toHaveProperty("disabled", false);
  expect(switchAccount.getAttribute("aria-busy")).toBeNull();
  expect(save.getAttribute("aria-disabled")).toBeNull();
});
