import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "../src/lib/query-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "./test-utils";
import userEvent from "@testing-library/user-event";

import { useAuth, type Profile } from "../src/auth/auth-context";
import { ProfileForm } from "../src/features/profile/profile-form";
import * as profileService from "../src/services/profile-service";
import * as storage from "../src/services/storage-service";

vi.mock("../src/auth/auth-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/auth/auth-context")>()),
  useAuth: vi.fn(),
}));
vi.mock("../src/services/profile-service");
vi.mock("../src/services/storage-service");

const TUTOR: Profile = {
  id: "u1", fullName: "Gia sư Quinn", role: "TUTOR",
  avatarPath: null, bio: "Dạy Toán 9 năm.", credentialSummary: null,
  timeZone: "Asia/Ho_Chi_Minh",
};

const retry = vi.fn();

function signedIn(profile: Profile) {
  vi.mocked(useAuth).mockReturnValue({ profile, retry } as unknown as ReturnType<typeof useAuth>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(storage.getAcceptString).mockReturnValue("image/jpeg,image/png,image/webp");
  vi.mocked(storage.getMaxSizeMB).mockReturnValue(1);
  vi.mocked(storage.getImageSources).mockImplementation((_b, path) => ({ src: `https://cdn.test/${path}` }));
  vi.mocked(storage.getPublicUrl).mockImplementation((_b, path) => `https://cdn.test/${path}`);
  vi.mocked(profileService.updateMyProfile).mockImplementation(async () => TUTOR);
});
afterEach(cleanup);

it("sends only the fields that changed and refreshes the signed-in profile", async () => {
  signedIn(TUTOR);
  const user = userEvent.setup();
  const client = createQueryClient();
  const invalidation = vi.spyOn(client, "invalidateQueries");
  render(<QueryClientProvider client={client}><ProfileForm /></QueryClientProvider>);

  const name = screen.getByLabelText("Display name");
  expect((name as HTMLInputElement).value).toBe("Gia sư Quinn");
  expect((screen.getByLabelText("About you") as HTMLTextAreaElement).value).toBe("Dạy Toán 9 năm.");

  await user.clear(name);
  await user.type(name, "Cô Quỳnh");
  await user.type(screen.getByLabelText("Qualifications and achievements"), "Thạc sĩ Toán");
  await user.click(screen.getByRole("button", { name: "Save profile" }));

  await waitFor(() => expect(profileService.updateMyProfile).toHaveBeenCalledTimes(1));
  // The untouched bio is left out entirely.
  expect(profileService.updateMyProfile).toHaveBeenCalledWith({
    fullName: "Cô Quỳnh", credentialSummary: "Thạc sĩ Toán",
  });
  expect(invalidation).toHaveBeenCalledWith({ queryKey: ["account", "anonymous", "me"] });
  expect(await screen.findByText("Profile saved.")).toBeTruthy();
});

it("saves nothing when the form is untouched", async () => {
  signedIn(TUTOR);
  const user = userEvent.setup();
  render(<ProfileForm />);

  await user.click(screen.getByRole("button", { name: "Save profile" }));
  expect(profileService.updateMyProfile).not.toHaveBeenCalled();
  expect(await screen.findByText("Profile saved.")).toBeTruthy();
});

it("rejects a name that is too short before calling the API", async () => {
  signedIn(TUTOR);
  const user = userEvent.setup();
  render(<ProfileForm />);

  await user.clear(screen.getByLabelText("Display name"));
  await user.type(screen.getByLabelText("Display name"), "7");
  await user.click(screen.getByRole("button", { name: "Save profile" }));

  expect(await screen.findByText("Use at least 2 characters, including a letter.")).toBeTruthy();
  expect(profileService.updateMyProfile).not.toHaveBeenCalled();
});

it("uploads a picture, previews it, and saves its path", async () => {
  signedIn(TUTOR);
  vi.mocked(storage.uploadFile).mockResolvedValue({
    path: "u1/1700000000-ab12cd.webp", publicUrl: "https://cdn.test/u1/1700000000-ab12cd.webp",
  });
  const user = userEvent.setup();
  render(<ProfileForm />);

  const file = new File(["x"], "me.webp", { type: "image/webp" });
  await user.upload(screen.getByLabelText("Profile picture"), file);

  await waitFor(() => expect(storage.uploadFile).toHaveBeenCalledWith("avatars", file));
  const preview = await screen.findByRole("img", { name: "Gia sư Quinn" });
  expect(preview.querySelector("img")?.getAttribute("src")).toBe("https://cdn.test/u1/1700000000-ab12cd.webp");

  await user.click(screen.getByRole("button", { name: "Save profile" }));
  await waitFor(() => expect(profileService.updateMyProfile)
    .toHaveBeenCalledWith({ avatarPath: "u1/1700000000-ab12cd.webp" }));
});

it("clears the picture with Remove", async () => {
  signedIn({ ...TUTOR, avatarPath: "u1/old.webp" });
  const user = userEvent.setup();
  render(<ProfileForm />);

  await user.click(screen.getByRole("button", { name: "Remove picture" }));
  await user.click(screen.getByRole("button", { name: "Save profile" }));

  await waitFor(() => expect(profileService.updateMyProfile).toHaveBeenCalledWith({ avatarPath: null }));
});

it("shows a failed upload without losing the form", async () => {
  signedIn(TUTOR);
  vi.mocked(storage.uploadFile).mockRejectedValue(new Error("File size exceeds 1 MB limit."));
  const user = userEvent.setup();
  render(<ProfileForm />);

  await user.upload(screen.getByLabelText("Profile picture"), new File(["x"], "big.webp", { type: "image/webp" }));

  expect(await screen.findByText("File size exceeds 1 MB limit.")).toBeTruthy();
  expect(screen.getByLabelText("Display name")).toBeTruthy();
});

it("shows per-field errors the API returns", async () => {
  signedIn(TUTOR);
  vi.mocked(profileService.updateMyProfile).mockRejectedValue(
    Object.assign(new Error("Invalid input."), { fields: { fullName: "Enter your name." } }),
  );
  const user = userEvent.setup();
  render(<ProfileForm />);

  await user.type(screen.getByLabelText("Display name"), " Lan");
  await user.click(screen.getByRole("button", { name: "Save profile" }));

  expect(await screen.findByText("Enter your name.")).toBeTruthy();
});

it("removes the replaced picture only after the profile is saved", async () => {
  signedIn({ ...TUTOR, avatarPath: "u1/old.webp" });
  vi.mocked(storage.uploadFile)
    .mockResolvedValueOnce({ path: "u1/first.webp", publicUrl: "https://cdn.test/u1/first.webp" })
    .mockResolvedValueOnce({ path: "u1/second.webp", publicUrl: "https://cdn.test/u1/second.webp" });
  const user = userEvent.setup();
  render(<ProfileForm />);

  const input = screen.getByLabelText("Profile picture");
  await user.upload(input, new File(["a"], "a.webp", { type: "image/webp" }));
  await waitFor(() => expect(storage.uploadFile).toHaveBeenCalledTimes(1));
  await user.upload(input, new File(["b"], "b.webp", { type: "image/webp" }));
  await waitFor(() => expect(storage.uploadFile).toHaveBeenCalledTimes(2));

  // Nothing is deleted while the change is still unsaved.
  expect(storage.deleteFile).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Save profile" }));
  await waitFor(() => expect(profileService.updateMyProfile)
    .toHaveBeenCalledWith({ avatarPath: "u1/second.webp" }));
  await waitFor(() => expect(storage.deleteFile).toHaveBeenCalledTimes(2));
  expect(storage.deleteFile).toHaveBeenCalledWith("avatars", "u1/first.webp");
  expect(storage.deleteFile).toHaveBeenCalledWith("avatars", "u1/old.webp");
});

it("keeps the picture input out of the tab order but still named", () => {
  signedIn(TUTOR);
  render(<ProfileForm />);

  const input = screen.getByLabelText("Profile picture");
  // The visible button opens it, so the hidden input must not be a silent tab stop.
  expect((input as HTMLInputElement).tabIndex).toBe(-1);
  // The size and format rule is read out with the button that opens the picker.
  const described = screen.getByRole("button", { name: "Upload picture" }).getAttribute("aria-describedby");
  expect(described).toBeTruthy();
  expect(document.getElementById(described!)?.textContent).toContain("max 1 MB");
});

it("moves focus to the field that was rejected", async () => {
  signedIn(TUTOR);
  const user = userEvent.setup();
  render(<ProfileForm />);

  const name = screen.getByLabelText("Display name");
  await user.clear(name);
  await user.type(name, "7");
  await user.tab();
  await user.click(screen.getByRole("button", { name: "Save profile" }));

  await waitFor(() => expect(document.activeElement).toBe(name));
});

it("announces failures and successes through live regions", async () => {
  signedIn(TUTOR);
  const user = userEvent.setup();
  render(<ProfileForm />);

  await user.click(screen.getByRole("button", { name: "Save profile" }));
  const success = await screen.findByText("Profile saved.");
  expect(success.closest("[role=status]")).toBeTruthy();

  vi.mocked(profileService.updateMyProfile).mockRejectedValue(new Error("Network unavailable."));
  await user.type(screen.getByLabelText("Display name"), "!");
  await user.click(screen.getByRole("button", { name: "Save profile" }));
  const failure = await screen.findByText("Network unavailable.");
  expect(failure.closest("[role=alert]")).toBeTruthy();
});

it("hides the tutor credentials field from a student", () => {
  signedIn({ ...TUTOR, role: "STUDENT", fullName: "Minh Anh" });
  render(<ProfileForm />);

  expect(screen.getByLabelText("Display name")).toBeTruthy();
  expect(screen.getByLabelText("About you")).toBeTruthy();
  expect(screen.queryByLabelText("Qualifications and achievements")).toBeNull();
});
