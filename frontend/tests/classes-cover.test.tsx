import { ClassListContext, createClassList } from "../src/features/classes/class-list";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

  renderClassesPage();
  const user = userEvent.setup();
  await screen.findByRole("link", { name: BASE_CLASS.name });
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Edit" }));

  expect(await screen.findByText(
    "New price takes effect on 11 January 2027 (Vietnam time). Lessons that already have a frozen rate keep that rate.",
  )).toBeTruthy();
  const editor = within(screen.getByRole("dialog", { name: "Edit class" }));
  expect(editor.getByText("Per scheduled session")).toBeTruthy();
  expect(editor.queryByRole("combobox", { name: "Tuition policy" })).toBeNull();
  expect(editor.getByLabelText("Session rate (VND)")).toBeTruthy();
});

it("explains the selected class and shows the unit for each compatible tuition policy", async () => {
  vi.mocked(classService.fetchClasses).mockResolvedValue([BASE_CLASS]);
  renderClassesPage();
  const user = userEvent.setup();
  await screen.findByRole("link", { name: BASE_CLASS.name });
  await user.click(screen.getByRole("button", { name: "New class" }));
  const editor = within(screen.getByRole("dialog", { name: "New class" }));
  expect(editor.getByLabelText("Monthly fee (VND)")).toBeTruthy();
  const classHelp = editor.getByRole("button", { name: "About class types" });
  await user.click(classHelp);
  const types = within(screen.getByRole("dialog", { name: "Class type guide" }));
  expect(types.getByText("Students book your available times, one student per slot.")).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(classHelp);

  await user.selectOptions(editor.getByLabelText("Class type"), "FLEXIBLE_PRIVATE");
  expect(editor.getByLabelText("Booking rate (VND)")).toBeTruthy();
  await user.selectOptions(editor.getByLabelText("Tuition policy"), "HOURLY");
  expect(editor.getByLabelText("Hourly rate (VND)")).toBeTruthy();
  expect(editor.getByText("/ hour")).toBeTruthy();
  expect(editor.getByText("Per student per hour.")).toBeTruthy();
  await user.click(editor.getByRole("button", { name: "About tuition policies" }));
  const policies = within(screen.getByRole("dialog", { name: "Tuition policy guide" }));
  expect(policies.getByText("Per booked session")).toBeTruthy();
  expect(policies.getByText("Per booking")).toBeTruthy();
  expect(policies.getByText("Good to know")).toBeTruthy();
  expect(policies.queryByText("Fixed monthly")).toBeNull();
  await user.keyboard("{Escape}");
  expect(editor.getByLabelText("Hourly rate (VND)")).toBeTruthy();
});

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
    await user.type(screen.getByLabelText("Monthly fee (VND)"), "800000");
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
    expect(screen.getByText("2 students enrolled")).toBeTruthy();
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

describe("Class schedule", () => {
  it("keeps weekly settings independent when adding and removing slots", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([BASE_CLASS]);
    vi.mocked(classService.createClass).mockResolvedValue({ ...BASE_CLASS, id: "new", name: "Piano" });
    renderClassesPage();
    await screen.findByText(BASE_CLASS.name);
    fireEvent.click(screen.getByRole("button", { name: "New class" }));
    fireEvent.change(screen.getByLabelText("Class name"), { target: { value: "Piano" } });
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText("Class type"), { target: { value: "FLEXIBLE_PRIVATE" } });
    fireEvent.change(screen.getByLabelText("Booking rate (VND)"), { target: { value: "200000" } });
    fireEvent.click(screen.getByRole("switch", { name: /Add availability/ }));
    fireEvent.click(screen.getByText("Add another slot"));
    fireEvent.click(screen.getByText("Add another slot"));
    fireEvent.click(screen.getByRole("button", { name: "Remove slot 2" }));
    fireEvent.change(within(screen.getAllByRole("group", { name: "Start time" })[1]).getByLabelText("Hour"),
      { target: { value: "14" } });
    const repeat = screen.getAllByLabelText("Repeat weekly");
    fireEvent.click(repeat[0]);
    fireEvent.change(screen.getByLabelText("Number of lessons"), { target: { value: "3" } });
    fireEvent.click(repeat[1]);
    expect(screen.getAllByLabelText("Number of lessons")).toHaveLength(2);
    fireEvent.click(repeat[1]);
    expect(screen.getByText("4 slots in total")).toBeTruthy();
    expect(screen.getByText("Slot 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(classService.createClass).toHaveBeenCalledWith(expect.objectContaining({
      capacity: null, schedule: expect.objectContaining({ start: "16:00", count: 3, weekdays: [expect.any(Number)],
        additionalSlots: [{ date: expect.any(String), start: "14:00", end: "17:30" }] }),
    })));
  });

  it("includes weekly lessons when creating a class", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([BASE_CLASS]);
    renderClassesPage();
    await screen.findByText(BASE_CLASS.name);
    vi.mocked(classService.createClass).mockResolvedValue({ ...BASE_CLASS, id: "new", name: "Math" });
    fireEvent.click(screen.getByRole("button", { name: "New class" }));
    fireEvent.change(screen.getByLabelText("Class name"), { target: { value: "Math" } });
    fireEvent.change(screen.getByLabelText("Monthly fee (VND)"), { target: { value: "500000" } });
    fireEvent.click(screen.getByRole("switch", { name: /Schedule lessons/ }));
    fireEvent.click(screen.getByLabelText("Repeat weekly"));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(classService.createClass).toHaveBeenCalledWith(expect.objectContaining({
      schedule: expect.objectContaining({ weekdays: [expect.any(Number)], count: 8, requestId: expect.any(String) }),
    })));
  });

  it("shows a booked time conflict only after Save and clears it when the slot changes", async () => {
    const item: ClassItem = { ...BASE_CLASS, classType: "FLEXIBLE_PRIVATE", capacity: null };
    vi.mocked(classService.fetchClasses).mockResolvedValue([item]);
    vi.mocked(classService.updateClass).mockResolvedValue(item);
    const conflict = "Slot 1 (03/01/2027, 16:00 - 17:30) overlaps an existing lesson or open slot.";
    vi.mocked(classService.updateClass).mockRejectedValueOnce(new Error(conflict));
    renderClassesPage();
    await screen.findByRole("link", { name: item.name });
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    fireEvent.click(await screen.findByRole("switch", { name: /Add availability/ }));
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(classService.updateClass).not.toHaveBeenCalled();
    fireEvent.click(save);
    expect((await screen.findByRole("alert")).textContent).toBe(conflict);
    expect(screen.queryByText("Check again")).toBeNull();
    expect(save.disabled).toBe(false);
    fireEvent.change(within(screen.getByRole("group", { name: "End time" })).getByLabelText("Hour"), { target: { value: "19" } });
    fireEvent.change(within(screen.getByRole("group", { name: "Start time" })).getByLabelText("Hour"), { target: { value: "18" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(save);
    await waitFor(() => expect(classService.updateClass).toHaveBeenCalledWith(item.id, expect.objectContaining({
      schedule: expect.objectContaining({ start: "18:00", end: "19:30" }),
    })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("hides flexible class slots until enabled and discards them when disabled", async () => {
    const item: ClassItem = { ...BASE_CLASS, classType: "FLEXIBLE_PRIVATE", capacity: null };
    vi.mocked(classService.fetchClasses).mockResolvedValue([item]);
    vi.mocked(classService.updateClass).mockResolvedValue(item);
    renderClassesPage();
    await screen.findByRole("link", { name: item.name });
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    const toggle = await screen.findByRole("switch", { name: /Add availability/ });
    expect(screen.queryByLabelText("Upcoming lesson")).toBeNull();
    expect(screen.queryByRole("group", { name: "Start time" })).toBeNull();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByText("Add another slot"));
    expect(screen.getByText("Slot 2")).toBeTruthy();
    fireEvent.click(screen.getAllByLabelText("Repeat weekly")[0]);
    const days = within(screen.getByRole("group", { name: "Repeat on" }));
    for (const day of days.getAllByRole("checkbox")) {
      if (!(day as HTMLInputElement).checked) fireEvent.click(day);
    }
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert").textContent).toContain("Slots 1 and 2 overlap");
    expect(classService.updateClass).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("switch", { name: /Add availability/ }));
    expect(screen.queryByText("Add another slot")).toBeNull();
    expect(screen.queryByRole("group", { name: "Start time" })).toBeNull();
    expect(screen.queryByRole("switch", { name: /Reschedule/ })).toBeNull();
    expect(classService.fetchUpcomingLessons).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(classService.updateClass).toHaveBeenCalled());
    expect(vi.mocked(classService.updateClass).mock.calls[0][1].schedule).toBeUndefined();
  });

  it("prefills Vietnam time and sends the selected lesson ID when editing", async () => {
    vi.mocked(classService.fetchClasses).mockResolvedValue([BASE_CLASS]);
    vi.mocked(classService.updateClass).mockResolvedValue({ ...BASE_CLASS, name: "Edited", enrollmentCount: 0 });
    vi.mocked(classService.fetchUpcomingLessons).mockResolvedValueOnce([{
      id: "lesson", startsAt: "2090-01-02T02:00:00.000Z", endsAt: "2090-01-02T03:00:00.000Z", recurringScheduleId: "series",
    }]);
    renderClassesPage();
    await screen.findByRole("link", { name: BASE_CLASS.name });
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    const hour = within(await screen.findByRole("group", { name: "Start time" })).getByLabelText("Hour") as HTMLSelectElement;
    expect(hour.value).toBe("09");
    fireEvent.change(hour, { target: { value: "08" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(classService.updateClass).toHaveBeenCalledWith(BASE_CLASS.id, expect.objectContaining({
      schedule: expect.objectContaining({ lessonId: "lesson", start: "08:00", end: "10:00", scope: "future" }),
    })));
    expect(await screen.findByText("Edited")).toBeTruthy();
    expect(screen.getByText("2 / 8 seats taken")).toBeTruthy();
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
  render(<MemoryRouter><ClassListContext.Provider value={list}><ClassesPage /></ClassListContext.Provider></MemoryRouter>);
  expect(screen.getByText(BASE_CLASS.name)).toBeTruthy();
  expect(await screen.findByText("Updated elsewhere")).toBeTruthy();
  expect(createClassList().getSnapshot().items).toBeUndefined();
});
