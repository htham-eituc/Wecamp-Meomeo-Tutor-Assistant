import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CalendarPage } from "../src/pages/tutor/calendar";
import { fetchCalendar, saveCalendarLesson, schedulePayload, toCalendarLesson, type SavedLesson } from "../src/services/scheduling-service";
import { initialDraft } from "../src/features/scheduling/schedule-model";

vi.mock("../src/lib/supabase", () => ({ authClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: "verified-tutor" } } }) } }) }));
const classId = "20000000-0000-0000-0000-000000000001";
const lessonId = "20000000-0000-0000-0000-000000000002";
const savedClass = { id: classId, name: "Real Private Piano", classType: "FIXED_PRIVATE" as const, tuitionPolicy: "FIXED_MONTHLY" as const, status: "PUBLISHED", enrollmentCount: 1 };
let stored: SavedLesson[];
let writes: { path: string; body: Record<string, unknown> }[];
let failNextSave: boolean;
let failReads: boolean;
let serverConflicts: boolean;

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2090-01-02T00:00:00+07:00"));
  stored = []; writes = []; failNextSave = false; failReads = false; serverConflicts = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer verified-tutor");
    const path = new URL(url, "http://localhost").pathname;
    if (init?.method === "POST") {
      const body = JSON.parse(init.body as string);
      if (path.endsWith("/preview")) return Response.json({ items: [], conflicts: serverConflicts ? [{ id: "outside-current-period" }] : [] });
      writes.push({ path, body });
      if (failNextSave) { failNextSave = false; throw new Error("Connection interrupted"); }
      if (path === `/api/scheduling/classes/${classId}/lessons`) {
        stored.push({ id: lessonId, classId, startsAt: `${body.date}T${body.start}:00+07:00`, endsAt: `${body.date}T${body.end}:00+07:00`, status: "SCHEDULED", recurringScheduleId: null, class: savedClass, participants: [] });
      } else if (path.endsWith("/reschedule")) {
        stored[0] = { ...stored[0], startsAt: body.startsAt, endsAt: body.endsAt };
      } else if (path.endsWith("/cancel")) stored[0] = { ...stored[0], status: "CANCELLED", cancellationReason: body.reason };
      else throw new Error(`Unexpected mutation ${path}`);
      return new Response(JSON.stringify({ items: stored }), { status: 201 });
    }
    if (failReads) throw new Error("Server unavailable");
    if (path === `/api/sessions/${lessonId}/notes`) return Response.json({ lessonId, students: [] });
    if (path === "/api/classes") return Response.json({ items: [savedClass] });
    if (path === "/api/scheduling/lessons") return Response.json({ items: stored, availability: [] });
    if (path.endsWith("/history")) return Response.json({ items: [] });
    throw new Error(`Unexpected request ${path}`);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function openCreate(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect(screen.getByRole("button", { name: "Schedule lessons" })).toHaveProperty("disabled", false));
  await user.click(screen.getByRole("button", { name: "Schedule lessons" }));
  expect(screen.getByRole("combobox", { name: "Class" })).toHaveProperty("value", classId);
  expect(screen.queryByRole("option", { name: "Math 9" })).toBeNull();
  // Fixed classes now default to a weekly series; these flows assert a single lesson.
  await user.click(screen.getByRole("checkbox", { name: "Repeat weekly" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Preview & check conflicts" }));
}

it("persists Calendar creation, rescheduling and cancellation through the API across page remounts", async () => {
  const user = userEvent.setup();
  let page = render(<CalendarPage />);
  await openCreate(user);
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm 1 lesson(s)" }));
  await screen.findByRole("button", { name: "Manage Real Private Piano on 2090-01-02" });
  expect(writes[0].path).toBe(`/api/scheduling/classes/${classId}/lessons`);
  expect(writes[0].body).toMatchObject({ date: "2090-01-02", start: "16:00", end: "17:30", requestId: expect.any(String) });
  page.unmount();
  page = render(<CalendarPage />);
  await user.click(await screen.findByRole("button", { name: "Manage Real Private Piano on 2090-01-02" }));
  const details = within(screen.getByRole("dialog", { name: "Real Private Piano" }));
  expect(details.getByRole("link", { name: "Open attendance" }).getAttribute("href")).toContain("lessonId=" + lessonId);
  await user.click(details.getByRole("button", { name: "Reschedule lesson" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Preview & check conflicts" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm 1 lesson(s)" }));
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[1].path).toBe(`/api/scheduling/lessons/${lessonId}/reschedule`);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await user.click(await screen.findByRole("button", { name: "Manage Real Private Piano on 2090-01-02" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel lesson" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm cancellation" }));
  await waitFor(() => expect(stored[0].status).toBe("CANCELLED"));
  page.unmount(); render(<CalendarPage />);
  const manage = await screen.findByRole("button", { name: "Manage Real Private Piano on 2090-01-02" });
  expect(within(manage.closest("tr")!).getByText("Cancelled")).toBeTruthy();
  expect(writes[2].body.reason).toBe("Cancelled by tutor.");
});

it("preserves a failed draft and retries with the same request ID without a false success", async () => {
  const user = userEvent.setup(); render(<CalendarPage />);
  await openCreate(user); failNextSave = true;
  await user.click(screen.getByRole("button", { name: "Confirm 1 lesson(s)" }));
  expect(await screen.findByText("Connection interrupted")).toBeTruthy();
  expect(screen.getByRole("dialog", { name: "Schedule lessons" })).toBeTruthy();
  expect(stored).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "Confirm 1 lesson(s)" }));
  await screen.findByRole("button", { name: "Manage Real Private Piano on 2090-01-02" });
  expect(writes).toHaveLength(2); expect(writes[0].body.requestId).toBe(writes[1].body.requestId);
  expect(stored).toHaveLength(1);
});

it("reports load failures and retries without replacing saved data with a demo schedule", async () => {
  failReads = true; const user = userEvent.setup(); render(<CalendarPage />);
  expect(await screen.findByText("Server unavailable")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Schedule lessons" })).toHaveProperty("disabled", true);
  expect(screen.queryByRole("button", { name: /Manage Math 9/ })).toBeNull();
  failReads = false; await user.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Schedule lessons" })).toHaveProperty("disabled", false));
});

it("converts recurrence weekdays and the original absence participant ID for backend requests", async () => {
  const draft = { ...initialDraft("2090-01-02"), classId, repeat: true, weekdays: [0, 6], count: 12 };
  expect(schedulePayload(draft)).toMatchObject({ weekdays: [1, 7], count: 12 });
  const original = { id: lessonId, classId, date: "2089-12-01", start: "16:00", student: "Same display name", absentStudents: ["Same display name"], participants: [{ id: "real-absence-id", studentName: "Same display name" }], history: [] };
  // Inspect the request without changing the fake schedule store.
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ id: "makeup" }));
  await saveCalendarLesson("makeup", { ...draft, students: ["Same display name"], fee: "included" }, original, "request-id");
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  expect(new URL(String(url), "http://localhost").pathname).toBe(`/api/scheduling/lessons/${lessonId}/make-up`);
  expect(JSON.parse(init!.body as string)).toMatchObject({ participantId: "real-absence-id", fee: "included", requestId: "request-id" });
});

it("maps saved timezone, attendance, series and linked makeup data after reload", () => {
  const result = toCalendarLesson({ id: lessonId, classId, startsAt: "2090-01-02T17:30:00Z", endsAt: "2090-01-02T18:30:00Z", status: "SCHEDULED", recurringScheduleId: "weekday-row", seriesId: "whole-series", class: savedClass, participants: [{ id: "participant", attendanceStatus: "PENDING", makeUpForParticipantId: "absence", billabilityOverride: false, unitRateSnapshot: null, enrollment: { student: { id: "student", fullName: "Piano Learner" } }, makeUpFor: { lessonSessionId: "original", lessonSession: { startsAt: "2089-12-01T02:00:00Z" } } }] });
  expect(result).toMatchObject({ date: "2090-01-03", start: "00:30", end: "01:30", seriesId: "whole-series", students: ["Piano Learner"], originalId: "original", originalDate: "2089-12-01", fee: "included", status: "makeup" });
});

it("loads tutor availability from the server and retains its real class", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ items: [], availability: [{ id: "slot", classId, startsAt: "2090-01-02T02:00:00Z", endsAt: "2090-01-02T03:00:00Z" }] }));
  expect(await fetchCalendar("2090-01-01", "2090-02-01", [{ ...savedClass, students: [] }])).toMatchObject([{ id: "slot", classId, student: "Real Private Piano", availability: true, status: "pending", start: "09:00" }]);
});

it("checks server conflicts before showing a green confirmation and permits correcting the preview", async () => {
  serverConflicts = true;
  const user = userEvent.setup(); render(<CalendarPage />);
  await openCreate(user);
  expect(await screen.findByText("The tutor has a conflicting lesson or available slot. Choose another time.")).toBeTruthy();
  expect(screen.queryByText("No schedule conflicts")).toBeNull();
  expect(screen.queryByRole("button", { name: "Confirm 1 lesson(s)" })).toBeNull();
  expect(writes).toHaveLength(0);
  serverConflicts = false;
  await user.click(screen.getByRole("button", { name: "Preview & check conflicts" }));
  expect(await screen.findByText("No schedule conflicts")).toBeTruthy();
});

it("allows makeup for a completed private absence while keeping reschedule and cancellation unavailable", async () => {
  stored = [{ id: lessonId, classId, startsAt: "2089-12-01T02:00:00Z", endsAt: "2089-12-01T03:00:00Z", status: "COMPLETED", recurringScheduleId: null, class: savedClass,
    participants: [{ id: "absence-id", attendanceStatus: "ABSENT", makeUpForParticipantId: null, billabilityOverride: null, unitRateSnapshot: null, enrollment: { student: { id: "student-id", fullName: "Absent Learner" } } }] }];
  const lesson = toCalendarLesson(stored[0]);
  const { LessonDetails } = await import("../src/features/scheduling/lesson-details");
  render(<LessonDetails lesson={lesson} classes={[{ ...savedClass, students: ["Absent Learner"] }]} onMakeup={vi.fn()} onClose={vi.fn()} onReschedule={vi.fn()} onCancel={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Schedule make-up" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Reschedule lesson" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancel lesson" })).toBeNull();
});

it("restores a future calendar period after reload and reads the saved lessons for that period", async () => {
  const user = userEvent.setup();
  const futureDate = "2090-01-09";
  stored = [{ id: lessonId, classId, startsAt: `${futureDate}T09:00:00+07:00`, endsAt: `${futureDate}T10:00:00+07:00`, status: "SCHEDULED", recurringScheduleId: null, class: savedClass, participants: [] }];
  const first = render(<CalendarPage />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Schedule lessons" })).toHaveProperty("disabled", false));
  expect(screen.queryByRole("button", { name: `Manage Real Private Piano on ${futureDate}` })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Next period" }));
  await screen.findByRole("button", { name: `Manage Real Private Piano on ${futureDate}` });
  expect(new URL(window.location.href).searchParams.get("calendarDate")).toBe(futureDate);
  first.unmount();
  render(<CalendarPage />);
  expect(await screen.findByRole("button", { name: `Manage Real Private Piano on ${futureDate}` })).toBeTruthy();
  expect(stored).toHaveLength(1);
});

it("restores month view after reload and tolerates invalid saved calendar parameters", async () => {
  window.history.replaceState(null, "", "/?calendarDate=invalid&calendarView=invalid");
  const user = userEvent.setup();
  const first = render(<CalendarPage />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Schedule lessons" })).toHaveProperty("disabled", false));
  await user.click(within(screen.getByRole("radiogroup", { name: "Calendar mode" })).getByRole("radio", { name: "Month" }));
  first.unmount(); render(<CalendarPage />);
  expect(within(screen.getByRole("radiogroup", { name: "Calendar mode" })).getByRole("radio", { name: "Month" }).getAttribute("aria-checked")).toBe("true");
});
