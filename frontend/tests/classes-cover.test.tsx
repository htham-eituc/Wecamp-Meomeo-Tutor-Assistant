import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

import { ClassesPage } from "../src/pages/tutor/classes";
import type { ClassItem } from "../src/services/class-service";
import * as classService from "../src/services/class-service";
import * as storageService from "../src/services/storage-service";

function renderClassesPage() {
  return render(<MemoryRouter><ClassesPage /></MemoryRouter>);
}

vi.mock("../src/services/class-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/services/class-service")>()),
  fetchClasses: vi.fn(),
  createClass: vi.fn(),
  updateClass: vi.fn(),
  archiveClass: vi.fn(),
}));

vi.mock("../src/services/storage-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/services/storage-service")>()),
  uploadFile: vi.fn(),
  deleteFile: vi.fn().mockResolvedValue(undefined),
  getImageSources: vi.fn((bucket: string, path: string) => ({ src: `https://cdn.example.test/${bucket}/${path}` })),
  getPublicUrl: vi.fn((bucket: string, path: string) => `https://cdn.example.test/${bucket}/${path}`),
}));

const BASE_CLASS: ClassItem = {
  id: "cls-1",
  tutorId: "tutor-1",
  name: "IELTS Speaking Group A",
  subject: "IELTS",
  description: "Weekly speaking practice",
  coverImagePath: null,
  classType: "FIXED_GROUP",
  tuitionPolicy: "FIXED_MONTHLY",
  tuitionAmount: 1500000,
  capacity: 8,
  totalSessions: null,
  selfEnrollmentEnabled: false,
  publicCode: null,
  enrollmentCount: 2,
  status: "PUBLISHED",
  publishedAt: "2026-01-01T00:00:00.000Z",
  archivedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(cleanup);

describe("ClassesPage cover image", () => {
  it("keeps class filters available while the list loads", async () => {
    let finish!: (classes: ClassItem[]) => void;
    vi.mocked(classService.fetchClasses).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    renderClassesPage();
    const user = userEvent.setup();

    expect(screen.getByRole("status").textContent).toBe("Loading classes…");
    expect(screen.queryByText("No classes yet")).toBeNull();
    await user.type(screen.getByRole("textbox", { name: "Search classes" }), "IELTS");
    await user.selectOptions(screen.getByRole("combobox", { name: "Class type" }), BASE_CLASS.classType);
    finish([BASE_CLASS, { ...BASE_CLASS, id: "other", name: "Piano", subject: "Piano" }]);

    expect(await screen.findByRole("link", { name: BASE_CLASS.name })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Piano" })).toBeNull();
    expect((screen.getByRole("textbox", { name: "Search classes" }) as HTMLInputElement).value).toBe("IELTS");
  });

  it("renders default cover for classes without a custom cover and public URL for classes with one", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([
      BASE_CLASS,
      { ...BASE_CLASS, id: "cls-2", name: "Math 1-on-1", coverImagePath: "tutor-1/custom.webp" },
    ]);

    const { container } = renderClassesPage();
    expect(await screen.findByText("IELTS Speaking Group A")).toBeTruthy();

    const imgs = container.querySelectorAll<HTMLImageElement>(".class-card__cover-img");
    expect(imgs).toHaveLength(2);
    expect(imgs[0].getAttribute("src")).toContain("class-cover-default");
    expect(imgs[1].getAttribute("src")).toBe("https://cdn.example.test/class-covers/tutor-1/custom.webp");

    // Broken custom cover gracefully falls back to default cover
    fireEvent.error(imgs[1]);
    expect(imgs[1].getAttribute("src")).toContain("class-cover-default");
  });

  it("uploads a cover in the create dialog and submits coverImagePath", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([BASE_CLASS]);
    vi.mocked(storageService.uploadFile).mockResolvedValue({
      path: "tutor-1/uploaded.webp",
      publicUrl: "https://cdn.example.test/class-covers/tutor-1/uploaded.webp",
    });
    vi.mocked(classService.createClass).mockResolvedValue({
      ...BASE_CLASS,
      id: "cls-new",
      name: "Piano Basics",
      coverImagePath: "tutor-1/uploaded.webp",
    });

    renderClassesPage();
    await screen.findByText("IELTS Speaking Group A");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "New class" }));

    const preview = screen.getByAltText("Cover preview") as HTMLImageElement;
    expect(preview.getAttribute("src")).toContain("class-cover-default");

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(["fake-image"], "cover.webp", { type: "image/webp" });
    await user.upload(fileInput, file);

    await waitFor(() => {
      expect(storageService.uploadFile).toHaveBeenCalledWith("class-covers", file);
    });
    expect(preview.getAttribute("src")).toBe("https://cdn.example.test/class-covers/tutor-1/uploaded.webp");
    expect(screen.getByRole("button", { name: "Change cover" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();

    await user.type(screen.getByLabelText("Class name"), "Piano Basics");
    await user.type(screen.getByLabelText("Tuition amount (₫)"), "800000");
    await user.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(classService.createClass).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Piano Basics",
          coverImagePath: "tutor-1/uploaded.webp",
        }),
      );
    });
  });

  it("allows removing an existing cover when editing a class", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([
      { ...BASE_CLASS, coverImagePath: "tutor-1/existing.png" },
    ]);
    vi.mocked(classService.updateClass).mockResolvedValue({ ...BASE_CLASS, coverImagePath: null });

    renderClassesPage();
    await screen.findByRole("link", { name: "IELTS Speaking Group A" });

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));

    const preview = screen.getByAltText("Cover preview") as HTMLImageElement;
    expect(preview.getAttribute("src")).toBe("https://cdn.example.test/class-covers/tutor-1/existing.png");

    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(preview.getAttribute("src")).toContain("class-cover-default");
    expect(screen.getByRole("button", { name: "Upload cover" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(classService.updateClass).toHaveBeenCalledWith(
        "cls-1",
        expect.objectContaining({ coverImagePath: null }),
      );
    });
  });

  it("shows upload error and clears it on a subsequent successful upload", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([BASE_CLASS]);
    vi.mocked(storageService.uploadFile)
      .mockRejectedValueOnce(new Error("File size exceeds 2 MB limit."))
      .mockResolvedValueOnce({
        path: "tutor-1/ok.png",
        publicUrl: "https://cdn.example.test/class-covers/tutor-1/ok.png",
      });

    renderClassesPage();
    await screen.findByText("IELTS Speaking Group A");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "New class" }));

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await user.upload(fileInput, new File(["big"], "big.png", { type: "image/png" }));
    expect(await screen.findByText("File size exceeds 2 MB limit.")).toBeTruthy();

    await user.upload(fileInput, new File(["small"], "small.png", { type: "image/png" }));
    await waitFor(() => {
      expect(screen.queryByText("File size exceeds 2 MB limit.")).toBeNull();
    });
  });

  it("counts seats only for classes that have a limit", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([
      {
        ...BASE_CLASS,
        id: "cls-priv",
        name: "Advanced CS",
        classType: "FLEXIBLE_PRIVATE",
        tuitionPolicy: "HOURLY",
        capacity: null,
        enrollmentCount: 2,
      },
      { ...BASE_CLASS, id: "cls-group", name: "Group", classType: "FIXED_GROUP", capacity: 5, enrollmentCount: 1 },
    ]);

    renderClassesPage();
    expect(await screen.findByText("Advanced CS")).toBeTruthy();
    expect(screen.getByText("2 students")).toBeTruthy();
    expect(screen.getByText("1 / 5 seats taken")).toBeTruthy();
    expect(screen.getAllByText("/ hour").length).toBeGreaterThan(0);
    expect(document.querySelector(".class-card__cover .class-card__status")).toBeTruthy();
    expect(document.querySelector(".class-card__body .class-card__subject-tag")).toBeTruthy();
  });

  it("offers an archived class a way back and restores it as a draft", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([
      { ...BASE_CLASS, id: "cls-old", name: "Retired Class", status: "ARCHIVED", archivedAt: "2026-06-01T00:00:00.000Z" },
    ]);
    vi.mocked(classService.updateClass).mockResolvedValue({ ...BASE_CLASS, id: "cls-old", status: "DRAFT" });

    renderClassesPage();
    await screen.findByText("Retired Class");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Actions" }));

    // Editing stays shut while the class is archived; only the way back is open.
    expect((screen.getByRole("menuitem", { name: "Edit" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("menuitem", { name: "Restore as draft" }));

    await waitFor(() => {
      expect(classService.updateClass).toHaveBeenCalledWith("cls-old", { status: "DRAFT" });
    });
  });
});
