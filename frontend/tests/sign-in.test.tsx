import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "./test-utils";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { useAuth } from "../src/auth/auth-context";
import { SignInPage } from "../src/pages/auth/sign-in";
import { EmailRequestPage } from "../src/pages/auth/email-request";
import { EmailVerifiedPage } from "../src/pages/auth/email-verified";
import { OAuthCallbackPage } from "../src/pages/auth/oauth-callback";

const auth = vi.hoisted(() => ({
  signInWithPassword: vi.fn(), signInWithOAuth: vi.fn(), signUp: vi.fn(), resetPasswordForEmail: vi.fn(),
}));
vi.mock("../src/lib/supabase", () => ({ authClient: () => ({ auth }) }));
vi.mock("../src/auth/auth-context", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/auth/auth-context")>(), useAuth: vi.fn(),
}));

function state(profile: ReturnType<typeof useAuth>["profile"] = null): ReturnType<typeof useAuth> {
  return {
    profile, session: null, loading: false, error: "", initialized: true,
    needsOnboarding: false, recovering: false, callbackFailure: "",
    retry: vi.fn(), signOut: vi.fn(),
  };
}
function Page({ register = false }: { register?: boolean }) {
  return <MemoryRouter initialEntries={["/sign-in"]}><Routes>
    <Route path="/sign-in" element={<SignInPage register={register} />} />
    <Route path="/register" element={<SignInPage register />} />
    <Route path="/resend-verification" element={<EmailRequestPage verification />} />
    <Route path="/tutor/dashboard" element={<p>Tutor workspace</p>} />
    <Route path="/student/schedule" element={<p>Student workspace</p>} />
  </Routes></MemoryRouter>;
}
async function fill() {
  const user = userEvent.setup();
  const switchAccount = screen.queryByRole("button", { name: "Use another account" });
  if (switchAccount) await user.click(switchAccount);
  await user.type(screen.getByLabelText("Email"), "unknown@example.com");
  await user.type(screen.getByLabelText("Password"), "UnknownPass1!");
  return user;
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useAuth).mockReturnValue(state());
  auth.signInWithPassword.mockResolvedValue({ data: { user: null, session: null }, error: { code: "invalid_credentials" } });
});
afterEach(cleanup);

describe("email/password sign-in", () => {
  it("keeps only the sign-in action below a temporary profile error", () => {
    const current = state();
    current.session = { user: { id: "student" } } as NonNullable<typeof current.session>;
    current.error = "Authentication service is temporarily unavailable. Please retry.";
    vi.mocked(useAuth).mockReturnValue(current);
    render(<Page />);
    expect(screen.getByRole("alert").textContent).toContain(current.error);
    expect(screen.getByRole("button", { name: "Sign in", exact: true })).toHaveProperty("disabled", false);
    expect(screen.queryByRole("button", { name: "Retry profile" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });
  it.each(["", "?intent=signin", "?intent=signup"])("sends new Google users directly to role selection (callback: %s)", (query) => {
    const current = { ...state(), needsOnboarding: true };
    current.session = { user: { id: "new-google-user" } } as NonNullable<typeof current.session>;
    vi.mocked(useAuth).mockReturnValue(current);
    render(<MemoryRouter initialEntries={[`/auth/callback${query}`]}><Routes>
      <Route path="/auth/callback" element={<OAuthCallbackPage />} />
      <Route path="/onboarding" element={<p>Choose your role</p>} />
    </Routes></MemoryRouter>);
    expect(screen.getByText("Choose your role")).toBeTruthy();
  });
  it.each([false, true])("does not offer the redundant signed-in identity registration (registration: %s)", (register) => {
    const current = state();
    current.session = { user: { id: "google-user" } } as NonNullable<typeof current.session>;
    vi.mocked(useAuth).mockReturnValue(current);
    render(<Page register={register} />);
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Create an account with this signed-in identity/ })).toBeNull();
  });
  it("separates the returning account screen from the sign-in form", async () => {
    vi.mocked(useAuth).mockReturnValue(state({ id: "previous", fullName: "Previous User", role: "TUTOR" }));
    render(<Page />);
    expect(screen.getByRole("heading", { name: "Previous User" })).toBeTruthy();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Use another account" }));
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue as Previous User" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to your account" }));
    expect(screen.getByRole("button", { name: "Continue as Previous User" })).toBeTruthy();
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });
  it("opens registration from the account screen after ending the previous session", async () => {
    const current = state({ id: "previous", fullName: "Previous User", role: "TUTOR" });
    vi.mocked(useAuth).mockReturnValue(current);
    render(<Page />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Create new account" }));
    expect(current.signOut).toHaveBeenCalledWith("local");
    expect(await screen.findByRole("heading", { name: "Create account" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue as Previous User" })).toBeNull();
  });
  it("keeps the account screen available when switching to registration fails", async () => {
    const current = state({ id: "previous", fullName: "Previous User", role: "TUTOR" });
    vi.mocked(current.signOut).mockRejectedValue(new Error("offline"));
    vi.mocked(useAuth).mockReturnValue(current);
    render(<Page />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Create new account" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Unable to switch accounts. Please try again.");
    expect(screen.getByRole("button", { name: "Use another account" })).toHaveProperty("disabled", false);
  });
  it("redirects successful signup to verification with the email prefilled", async () => {
    auth.signUp.mockResolvedValue({ data: { user: { id: "new-user", identities: [{ provider: "email" }] }, session: null }, error: null });
    render(<Page register />);
    const user = await fill();
    await user.type(screen.getByLabelText("Full name"), "New Student");
    await user.click(screen.getByRole("radio", { name: /^Student/ }));
    await user.type(screen.getByLabelText("Confirm password"), "UnknownPass1!");
    await user.click(screen.getByRole("button", { name: "Create account", exact: true }));
    expect(await screen.findByRole("heading", { name: "Verify your email" })).toBeTruthy();
    expect(screen.getByLabelText("Email")).toHaveProperty("value", "unknown@example.com");
    expect(screen.getByRole("button", { name: "Resend verification email" })).toBeTruthy();
    expect(auth.signUp).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ emailRedirectTo: `${window.location.origin}/email-verified` }) }));
  });
  it("shows email verified and signs out before returning to sign in", async () => {
    const current = state();
    current.session = { user: { id: "verified", email_confirmed_at: "2026-12-17" } } as NonNullable<typeof current.session>;
    vi.mocked(useAuth).mockReturnValue(current);
    render(<MemoryRouter><EmailVerifiedPage /></MemoryRouter>);
    expect(screen.getByRole("heading", { name: "Email verified" })).toBeTruthy();
    expect(screen.queryByText(/already signed in/)).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Go to sign in →" }));
    expect(current.signOut).toHaveBeenCalledWith("local");
  });
  it("does not claim success for invalid verification links", () => {
    vi.mocked(useAuth).mockReturnValue({ ...state(), callbackFailure: "Link expired" });
    render(<MemoryRouter><EmailVerifiedPage /></MemoryRouter>);
    expect(screen.getByRole("heading", { name: "Email verification needs attention" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Resend verification email" })).toBeTruthy();
  });
  it.each([false, true])("clears Google loading so the email form can be used (registration: %s)", async (register) => {
    auth.signInWithOAuth.mockResolvedValue({ data: {}, error: null });
    render(<Page register={register} />);
    const google = screen.getByRole("button", { name: "Continue with Google" });
    const submit = screen.getByRole("button", { name: register ? "Create account" : "Sign in", exact: true });
    expect(screen.getByText("OR")).toBeTruthy();
    if (!register) expect(screen.getByText(/New to MeoDesk/)).toBeTruthy();
    await userEvent.setup().click(google);
    expect(google).toHaveProperty("disabled", false);
    expect(google.getAttribute("aria-busy")).toBeNull();
    expect(submit).toHaveProperty("disabled", false);
    expect(submit.getAttribute("aria-busy")).toBeNull();
  });
  it.each([false, true])("clears cached Google loading on browser back (registration: %s)", async (register) => {
    auth.signInWithOAuth.mockReturnValue(new Promise(() => {}));
    render(<Page register={register} />);
    const google = screen.getByRole("button", { name: "Continue with Google" });
    const submit = screen.getByRole("button", { name: register ? "Create account" : "Sign in", exact: true });
    await userEvent.setup().click(google);
    expect(google.getAttribute("aria-busy")).toBe("true");
    expect(submit.getAttribute("aria-busy")).toBeNull();
    expect(submit).toHaveProperty("disabled", false);
    expect(submit.closest("form")?.getAttribute("aria-busy")).toBe("false");
    act(() => { window.dispatchEvent(new Event("pageshow")); });
    expect(google).toHaveProperty("disabled", false);
    expect(submit).toHaveProperty("disabled", false);
  });
  it.each([false, true])("can use email while Google is pending without a late Google redirect (registration: %s)", async (register) => {
    let finishGoogle!: (result: unknown) => void;
    auth.signInWithOAuth.mockReturnValue(new Promise((resolve) => { finishGoogle = resolve; }));
    auth.signInWithPassword.mockReturnValue(new Promise(() => {}));
    auth.signUp.mockReturnValue(new Promise(() => {}));
    render(<Page register={register} />);
    const user = await fill();
    if (register) {
      await user.type(screen.getByLabelText("Full name"), "New Student");
      await user.click(screen.getByRole("radio", { name: /^Student/ }));
      await user.type(screen.getByLabelText("Confirm password"), "UnknownPass1!");
    }
    const google = screen.getByRole("button", { name: "Continue with Google" });
    const submit = screen.getByRole("button", { name: register ? "Create account" : "Sign in", exact: true });
    await user.click(google);
    expect(submit).toHaveProperty("disabled", false);
    expect(submit.querySelector(".pw-spinner")).toBeNull();
    await user.click(submit);
    expect(register ? auth.signUp : auth.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(submit.getAttribute("aria-busy")).toBe("true");
    expect(google.getAttribute("aria-busy")).toBeNull();
    const redirect = vi.fn(() => "https://accounts.google.com/");
    await act(async () => { finishGoogle({ data: { get url() { return redirect(); } }, error: null }); });
    expect(redirect).not.toHaveBeenCalled();
    expect(submit.getAttribute("aria-busy")).toBe("true");
    expect(auth.signInWithOAuth).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ skipBrowserRedirect: true }) }));
  });
  it.each([false, true])("has a Google icon and no resend link (registration: %s)", (register) => {
    render(<Page register={register} />);
    expect(screen.queryByRole("link", { name: /resend verification/i })).toBeNull();
    const google = screen.getByRole("button", { name: "Continue with Google" });
    expect(google.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show password", exact: true })).toBeTruthy();
    if (register) expect(screen.getAllByRole("radio")).toHaveLength(2);
  });
  it("rejects unknown credentials without starting OAuth or registration", async () => {
    render(<Page />);
    const user = await fill();
    await user.click(screen.getByRole("button", { name: "Sign in", exact: true }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("No account matches these credentials"));
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: "unknown@example.com", password: "UnknownPass1!" });
    expect(auth.signInWithOAuth).not.toHaveBeenCalled();
    expect(auth.signUp).not.toHaveBeenCalled();
  });
  it("does not silently redirect into a restored Tutor session", async () => {
    vi.mocked(useAuth).mockReturnValue(state({ id: "previous-google-user", fullName: "Previous User", role: "TUTOR" }));
    render(<Page />);
    expect(screen.queryByText("Tutor workspace")).toBeNull();
    const user = await fill();
    await user.click(screen.getByRole("button", { name: "Sign in", exact: true }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("No account matches"));
    expect(screen.queryByText("Tutor workspace")).toBeNull();
    expect(auth.signInWithOAuth).not.toHaveBeenCalled();
  });
  it("Enter submits password login and cannot click the Google button", async () => {
    render(<Page />);
    const user = await fill();
    await user.keyboard("{Enter}");
    await screen.findByRole("alert");
    expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(auth.signInWithOAuth).not.toHaveBeenCalled();
  });
  it("a late restored Tutor session cannot override a pending or failed login", async () => {
    let fail!: () => void;
    auth.signInWithPassword.mockReturnValue(new Promise((resolve) => {
      fail = () => resolve({ data: { user: null, session: null }, error: { code: "invalid_credentials" } });
    }));
    const page = render(<Page />);
    const user = await fill();
    await user.click(screen.getByRole("button", { name: "Sign in", exact: true }));
    expect(screen.getByRole("button", { name: "Continue with Google" }).getAttribute("aria-busy")).toBeNull();
    vi.mocked(useAuth).mockReturnValue(state({ id: "old-google-tutor", fullName: "Previous User", role: "TUTOR" }));
    page.rerender(<Page />);
    expect(screen.queryByText("Tutor workspace")).toBeNull();
    await act(async () => { fail(); });
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("No account matches"));
    expect(screen.queryByText("Tutor workspace")).toBeNull();
    expect(auth.signInWithOAuth).not.toHaveBeenCalled();
  });
  it("starts OAuth only when the separate Google button is clicked", async () => {
    auth.signInWithOAuth.mockResolvedValue({ data: {}, error: null });
    render(<Page />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(auth.signInWithOAuth).toHaveBeenCalledTimes(1);
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    expect(auth.signUp).not.toHaveBeenCalled();
  });
  it("waits for the successful password identity's profile before navigating", async () => {
    auth.signInWithPassword.mockResolvedValue({ data: { user: { id: "student" }, session: { access_token: "test" } }, error: null });
    vi.mocked(useAuth).mockReturnValue(state({ id: "old-tutor", fullName: "Previous User", role: "TUTOR" }));
    const page = render(<Page />);
    const user = await fill();
    await user.click(screen.getByRole("button", { name: "Sign in", exact: true }));
    expect(screen.queryByText("Tutor workspace")).toBeNull();
    vi.mocked(useAuth).mockReturnValue(state({ id: "student", fullName: "Student", role: "STUDENT" }));
    page.rerender(<Page />);
    expect(await screen.findByText("Student workspace")).toBeTruthy();
  });
  it("continues a restored session only when explicitly requested", async () => {
    vi.mocked(useAuth).mockReturnValue(state({ id: "previous-google-user", fullName: "Previous User", role: "TUTOR" }));
    render(<Page />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Continue as Previous User" }));
    expect(await screen.findByText("Tutor workspace")).toBeTruthy();
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });
});


it("clears a stale credential error when either credential changes", async () => {
  render(<Page />);
  const user = await fill();
  await user.click(screen.getByRole("button", { name: "Sign in", exact: true }));
  await screen.findByRole("alert");
  await user.type(screen.getByLabelText("Email"), "x");
  expect(screen.queryByText(/No account matches/)).toBeNull();
  await user.click(screen.getByRole("button", { name: "Sign in", exact: true }));
  await screen.findByRole("alert");
  await user.type(screen.getByLabelText("Password"), "x");
  expect(screen.queryByText(/No account matches/)).toBeNull();
});

it("rejects incomplete recovery emails without starting a cooldown", async () => {
  localStorage.clear();
  auth.resetPasswordForEmail.mockResolvedValue({ error: null });
  render(<MemoryRouter><EmailRequestPage /></MemoryRouter>);
  const user = userEvent.setup();
  const email = screen.getByLabelText("Email");
  await user.type(email, "test@example");
  await user.click(screen.getByRole("button", { name: "Send reset link" }));
  expect(email.getAttribute("aria-invalid")).toBe("true");
  expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  expect(localStorage.getItem("meodesk:recovery-cooldown")).toBeNull();
  await user.type(email, ".com");
  await user.click(screen.getByRole("button", { name: "Send reset link" }));
  expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("test@example.com", expect.anything());
  localStorage.clear();
});

it("confirms the initial verification request and offers existing-account options", () => {
  render(<MemoryRouter initialEntries={[{ pathname: "/resend-verification", state: { email: "test@example.com", sent: true } }]}><EmailRequestPage verification /></MemoryRouter>);
  expect(screen.getByText("Check your inbox")).toBeTruthy();
  expect(screen.getByText("test@example.com")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in");
  expect(screen.getByRole("link", { name: "reset your password" }).getAttribute("href")).toBe("/forgot-password");
});


it.each([
  { data: { user: { id: "obfuscated", identities: [] }, session: null }, error: null },
  { data: { user: null, session: null }, error: { code: "user_already_exists", message: "User already registered" } },
  { data: { user: null, session: null }, error: { code: "email_exists", message: "Email exists" } },
])("keeps existing-email signup on registration with recovery options (%j)", async (response) => {
  auth.signUp.mockResolvedValue(response);
  render(<Page register />);
  const user = await fill();
  await user.type(screen.getByLabelText("Full name"), "Existing Student");
  await user.click(screen.getByRole("radio", { name: /^Student/ }));
  await user.type(screen.getByLabelText("Confirm password"), "UnknownPass1!");
  await user.click(screen.getByRole("button", { name: "Create account", exact: true }));
  expect(await screen.findByText("This email is already registered")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Verify your email" })).toBeNull();
  expect(screen.getByRole("link", { name: "sign in", exact: true }).getAttribute("href")).toBe("/sign-in");
  expect(screen.getByRole("button", { name: "Create account", exact: true })).toHaveProperty("disabled", false);
  await user.type(screen.getByLabelText("Email"), "x");
  expect(screen.queryByText("This email is already registered")).toBeNull();
});


it("clears registration errors when switching to sign in and back", async () => {
  auth.signUp.mockResolvedValue({ data: { user: { identities: [] } }, error: null });
  const page = render(<MemoryRouter><SignInPage register /></MemoryRouter>);
  const user = await fill();
  await user.type(screen.getByLabelText("Full name"), "Existing Student");
  await user.click(screen.getByRole("radio", { name: /^Student/ }));
  await user.type(screen.getByLabelText("Confirm password"), "UnknownPass1!");
  await user.click(screen.getByRole("button", { name: "Create account", exact: true }));
  expect(await screen.findByText("This email is already registered")).toBeTruthy();
  page.rerender(<MemoryRouter><SignInPage /></MemoryRouter>);
  expect(screen.queryByText("This email is already registered")).toBeNull();
  expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
  page.rerender(<MemoryRouter><SignInPage register /></MemoryRouter>);
  expect(screen.queryByText("This email is already registered")).toBeNull();
});
