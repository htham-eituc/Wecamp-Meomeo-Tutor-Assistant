import { lessonNotes } from "../src/services/lesson-note-service";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Attendance } from "../src/pages/tutor/attendance";
import { adapt, attendanceApi, submission, type LessonDto } from "../src/features/attendance/service";
import { draftFor, upcoming } from "../src/features/attendance/rules";
import { submission as validate, filters } from "../../backend/src/services/attendance-rules";
import { createAttendanceService } from "../../backend/src/services/attendance-service";
import type { PrismaClient } from "../../backend/src/generated/prisma/client";

vi.mock("../src/lib/supabase", () => ({
  authClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: "test" } } }) } }),
}));
afterEach(() => { vi.restoreAllMocks(); cleanup(); vi.unstubAllGlobals(); });

const id = crypto.randomUUID(), classId = crypto.randomUUID(), tutorId = crypto.randomUUID();
const day = new Date("2024-02-29");
async function detail(): Promise<LessonDto> {
  const enrollments = ["ARCHIVED", "ACTIVE"].map(status => ({
    id: crypto.randomUUID(), classId, startsOn: day, endsOn: day,
    createdAt: new Date("2024-02-27T00:00Z"), participationEndsAt: null, cancelledAt: null,
    student: { tutorId, id: crypto.randomUUID(), fullName: "Mai", status },
  }));
  const enrollment = enrollments[0];
  const lesson = {
    id, tutorId, classId, startsAt: new Date("2024-02-28T17:00Z"), endsAt: new Date("2024-02-28T18:00Z"),
    status: "SCHEDULED", rosterMode: "CLASS_ROSTER", updatedAt: day,
    class: { tutorId, name: "Math", status: "PUBLISHED", classType: "FIXED_GROUP",
      tuitionPolicy: "PER_ATTENDED_SESSION", enrollments, pricingTerms: [] },
    participants: [{ id: crypto.randomUUID(), lessonSessionId: id, enrollment, enrollmentId: enrollment.id,
      attendanceStatus: "PENDING", note: "Keep", unitRateSnapshot: 9007199254740993n,
      makeUps: [], ledgerEntries: [], billItems: [], _count: { makeUps: 0, ledgerEntries: 0, billItems: 0 } }],
  };
  const db = { $transaction: (run: (tx: unknown) => unknown) => run({ lessonSession: { findMany: () => [lesson] } }) };
  const service = createAttendanceService(db as unknown as PrismaClient, () => day);
  return JSON.parse(JSON.stringify(await service.detail(tutorId, id)));
}
function open(query: string) {
  // Keep the attendance HTTP assertions independent of the separate feedback GET.
  vi.spyOn(lessonNotes, "list").mockResolvedValue({ lessonId: id, className: "Math", tutorName: "Tutor",
    startsAt: day.toISOString(), endsAt: day.toISOString(), topic: null, students: [] });
  render(<MemoryRouter initialEntries={["/tutor/attendance?" + query]}><Attendance service={attendanceApi} /></MemoryRouter>);
  return userEvent.setup();
}
it("round trips the WM-54 effective roster through the real validator without notes or display fields", async () => {
  const dto = await detail();
  const lesson = adapt(dto);
  expect(lesson).toMatchObject({ date: "2024-02-29", time: "00:00", endTime: "01:00", kind: "Fixed Group" });
  expect(upcoming(lesson, new Date(dto.startsAt))).toBe(false);
  expect(lesson.roster[0].source?.unitRateSnapshot).toBe("9007199254740993");
  expect(lesson.roster[1].id).toBe("new:" + dto.participants[1].enrollmentId);
  for (const [code, mark] of Object.entries({ PENDING: "Pending", ABSENT: "Absent", PRESENT: "Present", NO_SHOW: "No-show" })) {
    const row = adapt({ ...dto, participants: [{ ...dto.participants[0], attendanceStatus: code as LessonDto["participants"][number]["attendanceStatus"] }] });
    expect(row.roster[0].mark).toBe(mark);
    expect(validate(submission(row, draftFor(row))).marks.get(row.roster[0].id)?.attendanceStatus).toBe(code);
  }
  expect(adapt({ ...dto, status: "CANCELLED" }).status).toBe("Canceled");
});
it("opens outside the matrix, skips locked rows, saves a partial roster and reconciles IDs and revision", async () => {
  const dto = await detail();
  const participantId = crypto.randomUUID();
  const saved = { ...dto, revision: "b".repeat(64), delivered: true, status: "COMPLETED",
    participants: [dto.participants[0], { ...dto.participants[1], participantId, attendanceStatus: "PRESENT",
      prepaidCovered: true, prepaidRemaining: 0, billable: false }] };
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(dto)).mockResolvedValueOnce(Response.json(saved))
    .mockResolvedValueOnce(Response.json({ error: { code: "STALE_REVISION" } }, { status: 409 }))
    .mockResolvedValueOnce(Response.json(saved));
  vi.stubGlobal("fetch", fetch);
  const user = open("lessonId=" + id + "&date=2020-01-01");
  await user.click(await screen.findByText("Mark remaining students present"));
  expect(screen.getAllByRole("radiogroup")).toHaveLength(1);
  await user.click(screen.getByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: "Save attendance" }));
  await screen.findByText(/One prepaid session used. Remaining: 0/);
  const [url, init] = fetch.mock.calls[1];
  expect(url).toBe(fetch.mock.calls[0][0]);
  expect(url).toMatch(new RegExp("/api/sessions/" + id + "/attendance$"));
  expect(init.method).toBe("PUT");
  expect(init.headers.Authorization).toBe("Bearer test");
  const body = JSON.parse(init.body);
  expect(validate(body).revision).toBe(dto.revision);
  expect(body).toEqual({ revision: dto.revision, delivered: true, participants: [
    { participantId: dto.participants[0].participantId, attendanceStatus: "PENDING" },
    { enrollmentId: dto.participants[1].enrollmentId, attendanceStatus: "PRESENT" },
  ] });
  await user.click(screen.getByText("Correct attendance"));
  await user.click(screen.getByRole("radio", { name: "Absent" }));
  await user.click(screen.getByText("Save corrections"));
  await screen.findByText(/Attendance changed/);
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({ revision: saved.revision,
    participants: [{ attendanceStatus: "PENDING" }, { participantId, attendanceStatus: "ABSENT" }] });
  expect(screen.queryByText("Retry")).toBeNull();
  await user.click(screen.getByText("Discard draft and reload latest"));
  await screen.findByText("Correct attendance");
  expect(fetch).toHaveBeenCalledTimes(4);
});
it("uses real classes and exclusive boundaries, ignoring a late previous week", async () => {
  const dto = await detail();
  const slow = Promise.withResolvers<Response>();
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ items: [{ id: classId, name: "Math" }, { id, name: "Other" }] }))
    .mockReturnValueOnce(slow.promise).mockResolvedValueOnce(Response.json({ items: [] }))
    .mockResolvedValueOnce(Response.json({ items: [] }));
  vi.stubGlobal("fetch", fetch);
  const user = open("date=2024-02-29");
  await user.click(await screen.findByText("Month"));
  await screen.findByText("No lessons this month");
  await act(async () => slow.resolve(Response.json({ items: [dto] })));
  expect(screen.queryByRole("table")).toBeNull();
  await user.selectOptions(screen.getByLabelText("Class"), id);
  await screen.findByText("No lessons this month");
  expect(fetch.mock.calls[0][0]).toMatch(/\/api\/classes$/);
  const queries = fetch.mock.calls.slice(1).map(([url]) => Object.fromEntries(new URL(url, location.href).searchParams));
  expect(queries).toEqual([
    { classId, from: "2024-02-26", to: "2024-03-04" },
    { classId, from: "2024-02-01", to: "2024-03-01" },
    { classId: id, from: "2024-02-01", to: "2024-03-01" },
  ]);
  queries.forEach(q => filters(q));
});
it("does not fetch demo lessons when there are no classes", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ items: [] }));
  vi.stubGlobal("fetch", fetch);
  open("");
  await screen.findByText("No classes available");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("keeps draft selections after a financial conflict and never displays raw database errors", async () => {
  const dto = await detail();
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(dto)).mockResolvedValueOnce(
    Response.json({ error: { code: "FINANCIAL_CONFLICT", message: "private SQL details" } }, { status: 409 }),
  );
  vi.stubGlobal("fetch", fetch);
  const user = open("lessonId=" + id);
  await user.click(await screen.findByRole("radio", { name: "No-show" }));
  await user.click(screen.getByRole("button", { name: "Save attendance" }));
  await screen.findByText(/Already billed/);
  expect(screen.getByText("No-show")).toBeTruthy();
  expect(screen.queryByText(/private SQL|Attendance saved/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});

it("maps every class label and handles unavailable lessons without raw error text", async () => {
  const dto = await detail();
  const types = ["FIXED_GROUP", "FIXED_PRIVATE", "FLEXIBLE_PRIVATE", "COURSE", "WORKSHOP"] as const;
  expect(types.map(classType => adapt({ ...dto, classType }).kind)).toEqual([
    "Fixed Group", "Fixed Private", "Flexible Private", "Fixed Course", "Workshop",
  ]);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ error: "internal details" }, { status: 404 })));
  open("lessonId=" + id);
  await screen.findByText(/Lesson unavailable/);
  expect(screen.queryByText("internal details")).toBeNull();
});

async function showTuition(policy: LessonDto["tuitionPolicy"], overrides: Partial<LessonDto["participants"][number]>, delivered = true) {
  const dto = await detail();
  const row = { ...dto.participants[0], attendanceStatus: "PRESENT", markLockReason: null, billable: false, ...overrides };
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({
    ...dto, tuitionPolicy: policy, participants: [row], delivered, status: delivered ? "COMPLETED" : "SCHEDULED",
  }));
  vi.stubGlobal("fetch", fetch);
  const user = open("lessonId=" + id);
  await screen.findByText(row.studentName);
  expect(fetch).toHaveBeenCalledTimes(1);
  return { user, fetch };
}

const chargeLabel = /^(Billable|Not billable|Covered by .+)$/;
it.each([
  ["FIXED_MONTHLY", "Covered by monthly tuition"],
  ["FIXED_COURSE_FEE", "Covered by course fee"],
  ["ONE_TIME_WORKSHOP_FEE", "Covered by workshop fee"],
] as const)("shows coverage for %s only outside correction mode", async (policy, label) => {
  const { user, fetch } = await showTuition(policy, {});
  expect(screen.getByText(chargeLabel).textContent).toBe(label);
  await user.click(screen.getByText("Correct attendance"));
  await user.click(screen.getByRole("radio", { name: "Absent" }));
  expect(screen.queryByText(chargeLabel)).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each(["PER_SESSION", "PER_ATTENDED_SESSION", "PER_SCHEDULED_SESSION", "PER_BOOKED_SESSION", "HOURLY"] as const)(
  "uses the saved server decision for %s, including overrides", async policy => {
    await showTuition(policy, { attendanceStatus: "ABSENT", billable: true, billabilityOverride: true });
    expect(screen.getByText(chargeLabel).textContent).toBe("Billable");
    cleanup();
    await showTuition(policy, { billable: false, billabilityOverride: false });
    expect(screen.getByText(chargeLabel).textContent).toBe("Not billable");
  },
);

it("keeps pending marks and unconfirmed delivery free of final charge labels", async () => {
  await showTuition("FIXED_MONTHLY", { attendanceStatus: "PENDING" });
  expect(screen.getByText("Pending")).toBeTruthy();
  expect(screen.queryByText(chargeLabel)).toBeNull();
  cleanup();
  await showTuition("HOURLY", {}, false);
  expect(screen.queryByText(chargeLabel)).toBeNull();
});

it("keeps actual prepaid coverage and a zero remaining balance visible", async () => {
  await showTuition("HOURLY", { prepaidCovered: true, prepaidRemaining: 0 });
  expect(screen.getByText(/One prepaid session used.*Remaining: 0/)).toBeTruthy();
  expect(screen.queryByText(chargeLabel)).toBeNull();
});

it("preserves financial and linked make-up warnings", async () => {
  await showTuition("PER_SESSION", { billable: true, markLockReason: "FINANCIAL_CONFLICT" });
  expect(screen.getByText(/Already billed · attendance locked/)).toBeTruthy();
  expect(screen.getByText("Billable")).toBeTruthy();
  cleanup();
  await showTuition("PER_SESSION", { attendanceStatus: "ABSENT", markLockReason: "MAKEUP_CONFLICT",
    activeMakeUp: { participantId: crypto.randomUUID(), lessonId: crypto.randomUUID() } });
  expect(screen.getByText(/This absence is linked to a make-up/)).toBeTruthy();
  expect(screen.getByText("Not billable")).toBeTruthy();
});
