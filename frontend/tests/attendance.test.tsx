import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Attendance } from "../src/pages/tutor/attendance";
import { fixtures } from "../src/features/attendance/fixtures";
import {
  apply,
  consumes,
  draftFor,
  eligible,
  handoff,
  readOnly,
  type Lesson,
  type Mark,
} from "../src/features/attendance/rules";
import { mockService } from "../src/features/attendance/service";
import { addDays } from "../src/lib/date";

afterEach(cleanup);
const now = new Date(2026, 5, 16, 18);
function lesson(id: string) {
  return fixtures(now).find((l) => l.id === id)!;
}
function set(l: Lesson, mark: Mark, delivered = true) {
  const d = draftFor(l);
  d.marks[l.roster[0].id] = mark;
  return apply(l, { ...d, delivered }, now);
}
it("uses inclusive enrollment dates and confirmed flexible bookings", () => {
  for (const id of ["english", "course", "workshop", "piano"]) {
    const l = lesson(id);
    const p = l.roster[0];
    expect(eligible(l, { ...p, start: l.date, end: l.date })).toBe(true);
    expect(eligible(l, { ...p, start: "2030-01-01" })).toBe(false);
    expect(eligible(l, { ...p, end: "2020-01-01" })).toBe(false);
  }
  expect(lesson("workshop").roster).toHaveLength(4);
  const l = lesson("speaking");
  expect(eligible(l, { ...l.roster[0], confirmed: false })).toBe(false);
});
it("guards future, empty and canceled sessions", () => {
  for (const id of ["next", "empty", "math"]) {
    const l = lesson(id);
    expect(readOnly(l, now)).toBeTruthy();
    expect(() => apply(l, draftFor(l), now)).toThrow();
  }
  expect(readOnly(lesson("english"), new Date(2026, 5, 16, 8))).toBeUndefined();
});
it("requires delivery for consumption and reverses the same participant's deduction", () => {
  const l = { ...lesson("speaking"), status: "Scheduled" as const };
  const scheduled = set(l, "Present", false);
  expect(consumes(scheduled, scheduled.roster[0])).toBe(false);
  const saved = set(scheduled, "Present");
  expect(consumes(saved, saved.roster[0])).toBe(true);
  for (const mark of ["Absent", "No-show", "Pending"] as const) {
    const corrected = set(saved, mark, false);
    expect(corrected.status).toBe("Completed");
    expect(consumes(corrected, corrected.roster[0])).toBe(false);
    const again = set(corrected, "Present");
    expect(again.roster).toEqual(saved.roster);
    expect(again.roster.filter((p) => consumes(again, p))).toHaveLength(1);
  }
});
it("never consumes another prepaid session for an included make-up", () => {
  const saved = set(lesson("included"), "Present");
  expect(saved.roster[0].prepaid).toBe(true);
  expect(saved.includedFor).toBe(lesson("original").roster[0].id);
  expect(consumes(saved, saved.roster[0])).toBe(false);
});
it("protects only linked absences and passes the original participant to scheduling", () => {
  const l = lesson("workshop");
  expect(l.roster.map((p) => handoff(l, p)?.participantId)).toEqual([
    undefined,
    undefined,
    "workshop-2",
    undefined,
  ]);
  const d = draftFor(l);
  d.marks["workshop-1"] = "Present";
  expect(() => apply(l, d, now)).toThrow(/make-up/);
  expect(set(l, "Absent").roster[1]).toEqual(l.roster[1]);
  expect(l.roster[0].mark).toBe("Present");
});
it("rejects stale simultaneous writes and preserves original history", async () => {
  const l = lesson("yesterday");
  const service = mockService([l], "", 0);
  const d = draftFor(l);
  d.marks[l.roster[0].id] = "Present";
  const results = await Promise.allSettled([service.save(l, d), service.save(l, d)]);
  expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
  expect((await service.list())[0].revision).toBe(1);
  expect(l.roster[0].mark).toBe("Pending");
});
function setup(id: string, fail = false) {
  const row = fixtures(addDays(new Date(), -1)).find((l) => l.id === id)!;
  const service = mockService([row], fail ? id : "", 1);
  render(
    <MemoryRouter initialEntries={["/tutor/attendance?lessonId=" + id]}>
      <Attendance service={service} />
    </MemoryRouter>,
  );
  return { user: userEvent.setup(), service };
}
it("keeps draft on failure, retries, completes with pending, corrects and discards safely", async () => {
  const { user, service } = setup("english", true);
  const click = async (name: string) => user.click(await screen.findByRole("button", { name }));
  const choose = async (mark: string) =>
    user.click(
      within(await screen.findByRole("radiogroup", { name: "Mai Nguyen" })).getByRole("radio", {
        name: mark,
      }),
    );
  await choose("Absent");
  await click("Save attendance");
  await screen.findByText(/Could not save/);
  expect((await service.list())[0].revision).toBe(0);
  await click("Retry");
  await screen.findByText(/remains scheduled/);
  await click("Continue marking");
  await screen.findByText(/3 still pending/);
  await user.click(screen.getByRole("checkbox"));
  await click("Save attendance");
  await screen.findByText(/delivery confirmed/);
  await click("Correct attendance");
  await click("Mark remaining students present");
  expect(screen.getByRole("radio", { name: "Absent", checked: true })).toBeTruthy();
  await click("Cancel");
  await click("Discard changes");
  await click("Correct attendance");
  await choose("No-show");
  await click("Save corrections");
  await screen.findByText(/Corrections saved/);
  const saved = (await service.list())[0];
  expect(saved.roster.map((p) => p.mark)).toEqual(["No-show", "Pending", "Pending", "Pending"]);
  expect(saved.status).toBe("Completed");
});
it("recovers a load failure and navigates dates", async () => {
  const service = mockService(fixtures(new Date()), "", 0);
  vi.spyOn(service, "list").mockRejectedValueOnce(Error());
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <Attendance service={service} />
    </MemoryRouter>,
  );
  await user.click(await screen.findByText("Retry"));
  await user.click(await screen.findByLabelText("Next day"));
  expect(screen.queryByText("Mark attendance")).toBeNull();
  await user.click(screen.getByLabelText("Next day"));
  await screen.findByText("No lessons on this date");
});

it("retains saved attendance across filtered overview and detail navigation", async () => {
  const service = mockService(fixtures(new Date()), "", 0);
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <Attendance service={service} />
    </MemoryRouter>,
  );
  await user.selectOptions(await screen.findByLabelText("Class"), "Conversation club");
  await user.selectOptions(screen.getByLabelText("Lesson status"), "Completed");
  await screen.findByText("No matching lessons");
  await user.selectOptions(screen.getByLabelText("Lesson status"), "Scheduled");
  await user.click(screen.getByRole("button", { name: /Mark attendance · Conversation/ }));
  await user.click(screen.getByText("Mark remaining students present"));
  await user.click(screen.getByText("Save attendance"));
  await screen.findByText(/remains scheduled/);
  await user.click(screen.getByRole("button", { name: "Attendance" }));
  await screen.findByText("2 of 2 marked");
  await user.click(screen.getByRole("button", { name: /Continue · Conversation/ }));
  expect(screen.getAllByRole("radio", { name: "Present", checked: true })).toHaveLength(2);
});

it("retains the included exemption even after correcting a make-up", () => {
  const delivered = set(lesson("included"), "Present");
  const restored = set(set(delivered, "Absent"), "Present");
  expect(consumes(restored, restored.roster[0])).toBe(false);
  expect(restored.includedFor).toBe(delivered.includedFor);
});
