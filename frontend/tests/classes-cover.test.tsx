import { ClassListContext, createClassList } from "../src/features/classes/class-list";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ClassesPage } from "../src/pages/tutor/classes";
import type { ClassItem } from "../src/services/class-service";
import * as classService from "../src/services/class-service";
import * as storageService from "../src/services/storage-service";

vi.mock("../src/services/class-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/services/class-service")>()),
  fetchClasses: vi.fn(),
  fetchUpcomingLessons: vi.fn().mockResolvedValue([]),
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

it("shows the server's effective date and explains that frozen lesson rates stay in place", async () => {
  vi.mocked(classService.fetchClasses).mockResolvedValue([{
    ...BASE_CLASS,
    tuitionPolicy: "PER_SCHEDULED_SESSION",
    nextPriceEffectiveFrom: "2027-01-11",
  }]);

  render(<ClassesPage />);
  await userEvent.setup().click(await screen.findByText(BASE_CLASS.name));

  expect(await screen.findByText(
    "New price takes effect on 11 January 2027 (Vietnam time). Lessons that already have a frozen rate keep that rate.",
  )).toBeTruthy();
});

describe("ClassesPage cover image", () => {
  it("renders default cover for classes without a custom cover and public URL for classes with one", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([
      BASE_CLASS,
      { ...BASE_CLASS, id: "cls-2", name: "Math 1-on-1", coverImagePath: "tutor-1/custom.webp" },
    ]);

    const { container } = render(<ClassesPage />);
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

    render(<ClassesPage />);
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

    render(<ClassesPage />);
    const cardTitle = await screen.findByText("IELTS Speaking Group A");

    const user = userEvent.setup();
    await user.click(cardTitle);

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

    render(<ClassesPage />);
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

  it("displays capacity 1 for private classes even when stored capacity is null", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([
      {
        ...BASE_CLASS,
        id: "cls-priv",
        name: "Advanced CS",
        classType: "FLEXIBLE_PRIVATE",
        tuitionPolicy: "HOURLY",
        capacity: null,
        enrollmentCount: 0,
      },
    ]);

    render(<ClassesPage />);
    expect(await screen.findByText("Advanced CS")).toBeTruthy();
    expect(screen.getByText("0 / 1")).toBeTruthy();
    expect(screen.getByText("/ hour")).toBeTruthy();
    expect(document.querySelector(".class-card__cover .class-card__status")).toBeTruthy();
    expect(document.querySelector(".class-card__body .class-card__subject-tag")).toBeTruthy();
  });

  it("offers an archived class a way back and restores it as a draft", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([
      { ...BASE_CLASS, id: "cls-old", name: "Retired Class", status: "ARCHIVED", archivedAt: "2026-06-01T00:00:00.000Z" },
    ]);
    vi.mocked(classService.updateClass).mockResolvedValue({ ...BASE_CLASS, id: "cls-old", status: "DRAFT" });

    render(<ClassesPage />);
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

describe("Class schedule", () => {
  it("includes weekly lessons when creating a class", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([BASE_CLASS]);
    render(<ClassesPage />);
    await screen.findByText(BASE_CLASS.name);
    vi.mocked(classService.createClass).mockResolvedValue({ ...BASE_CLASS, id: "new", name: "Math" });
    fireEvent.click(screen.getByRole("button", { name: "New class" }));
    fireEvent.change(screen.getByLabelText("Class name"), { target: { value: "Math" } });
    fireEvent.change(screen.getByLabelText(/Tuition amount/), { target: { value: "500000" } });
    fireEvent.click(screen.getByRole("switch", { name: /Schedule lessons/ }));
    fireEvent.click(screen.getByLabelText("Repeat weekly"));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(classService.createClass).toHaveBeenCalledWith(expect.objectContaining({
      schedule: expect.objectContaining({ weekdays: [expect.any(Number)], count: 8, requestId: expect.any(String) }),
    })));
  });

  it("prefills Vietnam time and sends the selected lesson ID when editing", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([BASE_CLASS]);
    vi.mocked(classService.updateClass).mockResolvedValue({ ...BASE_CLASS, name: "Edited", enrollmentCount: 0 });
    vi.mocked(classService.fetchUpcomingLessons).mockResolvedValueOnce([{
      id: "lesson", startsAt: "2090-01-02T02:00:00.000Z", endsAt: "2090-01-02T03:00:00.000Z", recurringScheduleId: "series",
    }]);
    render(<ClassesPage />);
    fireEvent.click(await screen.findByText(BASE_CLASS.name));
    const hour = within(await screen.findByRole("group", { name: "Start time" })).getByLabelText("Hour") as HTMLSelectElement;
    expect(hour.value).toBe("09");
    fireEvent.change(hour, { target: { value: "08" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(classService.updateClass).toHaveBeenCalledWith(BASE_CLASS.id, expect.objectContaining({
      schedule: expect.objectContaining({ lessonId: "lesson", start: "08:00", end: "10:00", scope: "future" }),
    })));
    expect(await screen.findByText("Edited")).toBeTruthy();
    expect(screen.getByText("2 / 8")).toBeTruthy();
    expect(classService.fetchClasses).toHaveBeenCalledTimes(1);
  });
});

it("shows the cached list immediately on return while refreshing it in the background", async () => {
  const list = createClassList();
  vi.mocked(classService.fetchClasses).mockResolvedValueOnce([BASE_CLASS]);
  list.preload();
  await list.refresh();
  expect(classService.fetchClasses).toHaveBeenCalledTimes(1);
  vi.mocked(classService.fetchClasses).mockResolvedValueOnce([{ ...BASE_CLASS, name: "Updated elsewhere" }]);
  render(<ClassListContext.Provider value={list}><ClassesPage /></ClassListContext.Provider>);
  expect(screen.getByText(BASE_CLASS.name)).toBeTruthy();
  expect(await screen.findByText("Updated elsewhere")).toBeTruthy();
  expect(createClassList().getSnapshot().items).toBeUndefined();
});
