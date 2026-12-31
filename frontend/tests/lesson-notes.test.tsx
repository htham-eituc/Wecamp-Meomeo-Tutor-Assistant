import * as storage from "../src/services/storage-service";
import { TutorFeedback } from "../src/features/lesson-notes/tutor-feedback";
import { reconcileFeedback, remapDraft } from "../src/features/lesson-notes/attendance-feedback";
import { LessonDetails } from "../src/features/scheduling/lesson-details";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createRef } from "react";
import { LessonNotes, type NoteGuard } from "../src/features/lesson-notes/lesson-notes";
import { LessonDetail } from "../src/features/attendance/lesson-detail";
import { fixtures } from "../src/features/attendance/fixtures";
import { ApiError } from "../src/services/api";
import { lessonNotes, type NoteRoster } from "../src/services/lesson-note-service";

vi.mock("../src/lib/supabase", () => ({
  authClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: "fixture" } } }) } }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const lessonId = "00000000-0000-4000-8000-000000000001";
const roster: NoteRoster = {
  lessonId, tutorName: "Ms Lan", className: "Piano", topic: "Chords", startsAt: "2025-06-30T17:00:00Z", endsAt: "2025-06-30T18:00:00Z",
  students: ["An", "Mai"].map(name => ({
    studentId: name, studentName: name, enrollmentId: "e" + name, participantId: name, revision: "0", noteUpdatedAt: null, note: null,
  })),
};
const saved = { ...roster.students[0], revision: "1", note: { text: "Bài tập\n  Tốt" } };
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (value: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value } });
async function open() {
  expect(screen.queryByRole("button", { name: /^(Show|Hide) feedback/ })).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Add note for An" }));
}

it("loads once, creates and edits with authenticated revisions and restores focus", async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json(roster))
    .mockResolvedValueOnce(Response.json({ ...roster, students: [saved] }))
    .mockResolvedValueOnce(Response.json({ ...roster, students: [{ ...saved, revision: "2", note: {
      text: "<b>New</b>",
    } }] }));
  vi.stubGlobal("fetch", request);
  render(<LessonNotes lessonId={lessonId} guard={null} />);
  await open();
  expect(screen.getByLabelText("Feedback for An")).toBe(document.activeElement);
  expect(screen.getByText(/Piano.*1 Jul 2025.*00:00.*Chords/)).toBeTruthy();
  type("  " + saved.note.text + " ");
  click("Save note");
  await screen.findByText("Feedback saved for An.");
  expect(document.activeElement).toBe(screen.getByLabelText("Edit note for An"));
  click("Edit note for An");
  expect(screen.getByText(/Tutor · Ms Lan/)).toBeTruthy();
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(saved.note.text);
  type("<b>New</b>");
  click("Save note");
  await screen.findByText("Feedback saved for An.");
  click("Edit note for An");
  expect(screen.getByText("This feedback will be visible to An.")).toBeTruthy();
  expect(screen.getByDisplayValue("<b>New</b>")).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(3);
  const [url, init] = request.mock.calls[2];
  expect(url).toContain("/sessions/" + lessonId + "/students/An/note");
  expect(init.headers.Authorization).toBe("Bearer fixture");
  expect(JSON.parse(init.body)).toEqual({ enrollmentId: "eAn", participantId: "An", revision: "1", text: "<b>New</b>" });
});

it("validates Unicode, prevents repeated saves, preserves failed drafts and guards switching", async () => {
  vi.spyOn(lessonNotes, "list").mockResolvedValue(roster);
  const save = vi.spyOn(lessonNotes, "save").mockRejectedValueOnce(Error()).mockResolvedValue(saved);
  const guard = createRef<NoteGuard>();
  render(<LessonNotes lessonId={lessonId} guard={guard} />);
  await open();
  for (const text of ["", "  ", "🎵".repeat(2001)]) {
    type(text);
    fireEvent.blur(screen.getByRole("textbox"));
    expect((screen.getByRole("button", { name: "Save note" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe(text.trim() ? "Feedback cannot exceed 2,000 characters." : "Please enter your feedback.");
  }
  expect(save).not.toHaveBeenCalled();
  type("🎵".repeat(2000));
  expect(screen.getByText("2,000 / 2,000")).toBeTruthy();
  type(saved.note.text);
  expect(guard.current?.canLeave()).toBe(false);
  click("Cancel");
  click("Keep editing");
  click("Save note");
  const saving = screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement;
  expect(saving.disabled).toBe(true);
  fireEvent.click(saving);
  await screen.findByText("Retry save");
  expect(save).toHaveBeenCalledTimes(1);
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(saved.note.text);
  click("Retry save");
  await screen.findByText("Feedback saved for An.");
  click("Add note for Mai");
  expect(screen.getByDisplayValue("")).toBeTruthy();
});

it("keeps the draft separate from a conflicting version until reviewed", async () => {
  vi.spyOn(lessonNotes, "list").mockResolvedValueOnce(roster).mockResolvedValue({ ...roster, students: [saved] });
  vi.spyOn(lessonNotes, "save").mockRejectedValue(new ApiError(409, "Conflict"));
  render(<LessonNotes lessonId={lessonId} guard={null} />);
  await open();
  type("My draft");
  click("Save note");
  fireEvent.click(await screen.findByText("Check latest"));
  await screen.findByText(/Latest saved note/);
  expect(screen.getByDisplayValue("My draft")).toBeTruthy();
  expect(screen.getByText(/Bài tập/)).toBeTruthy();
});

it("ignores late responses across lessons, reports unavailable storage and supports retry", async () => {
  let finish!: (value: NoteRoster) => void;
  vi.spyOn(lessonNotes, "list").mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockRejectedValueOnce(new ApiError(503, "", { code: "NOTE_UNAVAILABLE" }))
    .mockResolvedValue({ ...roster, students: [] });
  const { rerender } = render(<LessonNotes lessonId={lessonId} guard={null} />);
  expect(screen.queryByRole("button", { name: /^(Show|Hide) feedback/ })).toBeNull();
  expect(screen.getByText(/Loading feedback/)).toBeTruthy();
  rerender(<LessonNotes lessonId={lessonId.slice(0, -1) + "2"} guard={null} />);
  expect(screen.queryByRole("button", { name: /^(Show|Hide) feedback/ })).toBeNull();
  await screen.findByText(/Couldn’t load the feedback/);
  finish(roster);
  click("Retry loading feedback");
  await screen.findByText(/No eligible students/);
  expect(screen.queryByText("An")).toBeNull();
});

it("note-only saves leave pending attendance edits untouched", async () => {
  vi.spyOn(lessonNotes, "list").mockResolvedValue(roster);
  vi.spyOn(lessonNotes, "save").mockResolvedValue(saved);
  const now = new Date(2026, 5, 16, 18);
  const lesson = { ...fixtures(now).find(l => l.roster.length > 1)!, id: lessonId,
    date: "2026-06-15", status: "Scheduled" as const };
  lesson.roster = lesson.roster.map(p => ({ ...p, mark: "Pending" }));
  Object.assign(lesson.roster[0], { studentId: "An", enrollmentId: "eAn", name: "An" });
  const service = { classes: [], list: vi.fn(), save: vi.fn() };
  render(<LessonDetail lesson={lesson} now={now} service={service} onSaved={vi.fn()} back={vi.fn()} />);
  click("Mark remaining students present");
  await open();
  type(saved.note.text);
  click("Save note");
  await waitFor(() => expect(screen.getByText("Feedback saved for An.")).toBeTruthy());
  expect(screen.getByText(/marked · 0 pending/)).toBeTruthy();
  expect(service.save).not.toHaveBeenCalled();
});

it("does not report success when access changes or the server returns another student", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(roster))
    .mockResolvedValueOnce(Response.json({ error: "Forbidden" }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ ...roster, students: [{ ...saved, studentId: "Mai" }] })));
  render(<LessonNotes lessonId={lessonId} guard={null} />);
  await open();
  type("Draft text");
  click("Save note");
  await screen.findByText(/Access or enrollment changed/);
  expect((screen.getByRole("button", { name: "Save note" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByDisplayValue("Draft text")).toBeTruthy();
});

it("rejects a mismatched student in a successful response", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(roster))
    .mockResolvedValueOnce(Response.json({ ...roster, students: [{ ...saved, studentId: "Mai" }] })));
  render(<LessonNotes lessonId={lessonId} guard={null} />);
  await open();
  type("Draft text");
  click("Save note");
  await screen.findByText(/Couldn’t save your feedback/);
  expect(screen.getByDisplayValue("Draft text")).toBeTruthy();
  expect(screen.queryByText(/Note saved/)).toBeNull();
});

function calendar() {
  const onClose = vi.fn();
  const onCancel = vi.fn();
  const lesson = {
    id: lessonId, classId: "math", student: "Math", date: "2025-07-01", start: "09:00", end: "10:00",
    status: "scheduled" as const, absentStudents: [], history: [], students: ["An", "Mai"],
    participants: [{ id: "m", studentName: "Mai" }, { id: "a", studentName: "An" }],
  };
  render(<LessonDetails lesson={lesson} onClose={onClose} onCancel={onCancel}
    onReschedule={vi.fn()} onMakeup={vi.fn()} />);
  return { onClose, onCancel };
}

const unavailable = () => new ApiError(503, "raw internal detail", { code: "NOTE_UNAVAILABLE" });

it("Calendar joins by participant ID, includes unmaterialized enrollments once and guards a dirty editor", async () => {
  const list = vi.spyOn(lessonNotes, "list").mockResolvedValue({ ...roster, students: [
    { ...roster.students[0], participantId: "a" }, { ...roster.students[1], participantId: "m" },
    { ...roster.students[0], studentId: "other", participantId: null, studentName: "Kim", enrollmentId: "eKim" },
  ] });
  const { onClose, onCancel } = calendar();
  expect(list).toHaveBeenCalledOnce();
  await open();
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  const rows = screen.getAllByRole("row");
  expect(within(rows[1]).getByLabelText("Add note for Mai")).toBeTruthy();
  expect(within(rows[2]).getByLabelText("Add note for An")).toBeTruthy();
  expect(screen.getAllByText("Kim")).toHaveLength(1);
  type("Draft");
  click("Cancel lesson");
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  click("Add note for Mai");
  click("Keep editing");
  expect(onClose).not.toHaveBeenCalled();
  expect(onCancel).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("Draft")).toBeTruthy();
  expect(list).toHaveBeenCalledTimes(1);
});

it("keeps avatars, marks and feedback actions together when the roster order differs", async () => {
  vi.spyOn(storage, "getImageSources").mockImplementation((_, path) => ({ src: "/" + path }));
  vi.spyOn(lessonNotes, "list").mockResolvedValue({ ...roster, students: [saved, roster.students[1]] });
  render(<LessonDetails lesson={{
    id: lessonId, classId: "math", student: "Math", date: "2025-07-01", start: "09:00", end: "10:00",
    status: "scheduled", history: [], absentStudents: ["An"], presentStudents: ["Mai"],
    participants: [{ id: "Mai", studentName: "Mai", avatarPath: "mai.png" }, { id: "An", studentName: "An" }],
  }} onClose={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} onMakeup={vi.fn()} />);
  const edit = await screen.findByRole("button", { name: "Edit note for An" });
  const mai = within(screen.getByRole("button", { name: "Add note for Mai" }).closest("tr")!);
  const an = within(edit.closest("tr")!);
  expect(screen.getAllByRole("table")).toHaveLength(1);
  expect(mai.getByRole("img", { name: "Mai" }).querySelector("img")?.getAttribute("src")).toBe("/mai.png");
  expect(an.getByRole("img", { name: "An" }).textContent).toBe("A");
  expect(mai.getByText("Present")).toBeTruthy();
  expect(an.getByText("Absent")).toBeTruthy();
  fireEvent.click(edit);
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(saved.note.text);
  expect(edit.getAttribute("aria-expanded")).toBe("true");
});

it("Calendar storage errors stay local, allow closing and never retry automatically", async () => {
  const list = vi.spyOn(lessonNotes, "list").mockRejectedValue(unavailable());
  const { onClose, onCancel } = calendar();
  expect(screen.queryByRole("button", { name: /^(Show|Hide) feedback/ })).toBeNull();
  await screen.findByText(/Couldn’t load the feedback/);
  expect(screen.queryByText(/raw internal/)).toBeNull();
  expect(screen.getByRole("table")).toBeTruthy();
  click("Cancel lesson");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
  expect(list).toHaveBeenCalledOnce();
});

it("Attendance keeps its own order and draft across 503, manual retry and cancellation", async () => {
  const list = vi.spyOn(lessonNotes, "list").mockRejectedValueOnce(unavailable())
    .mockResolvedValue({ ...roster, students: [...roster.students].reverse() });
  const now = new Date(2026, 5, 16, 18);
  const base = fixtures(now).find(l => l.roster.length > 1)!;
  const lesson = { ...base, id: lessonId, date: "2026-06-15", status: "Scheduled" as const,
    roster: ["Mai", "An"].map(name => ({ ...base.roster[0], id: name, name, studentId: name,
      enrollmentId: name === "An" ? "eAn" : "old", mark: "Pending" as const, linkedMakeUp: undefined })) };
  const service = { classes: [], list: vi.fn(), save: vi.fn() };
  render(<LessonDetail lesson={lesson} now={now} service={service} onSaved={vi.fn()} back={vi.fn()} />);
  click("Mark remaining students present");
  expect(list).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: /^(Show|Hide) feedback/ })).toBeNull();
  await screen.findByText(/Couldn’t load the feedback/);
  expect(screen.getByText(/marked · 0 pending/)).toBeTruthy();
  expect(list).toHaveBeenCalledOnce();
  click("Retry loading feedback");
  fireEvent.click(await screen.findByLabelText("Add note for An"));
  expect(screen.queryByLabelText("Add note for Mai")).toBeNull();
  type("Unsaved");
  fireEvent.click(within(screen.getByLabelText("Note editor")).getByText("Cancel"));
  click("Discard changes");
  expect(document.activeElement).toBe(screen.getByLabelText("Add note for An"));
  expect(screen.getAllByText(/^(An|Mai)$/).map(node => node.textContent)).toEqual(["An", "Mai"]);
  expect(screen.getByText(/marked · 0 pending/)).toBeTruthy();
  expect(service.save).not.toHaveBeenCalled();
});

it("a failed feedback save with 503 preserves the draft without retrying or reporting success", async () => {
  vi.spyOn(lessonNotes, "list").mockResolvedValue(roster);
  const save = vi.spyOn(lessonNotes, "save").mockRejectedValue(unavailable());
  render(<LessonNotes lessonId={lessonId} guard={null} />);
  await open();
  type("Keep this");
  click("Save note");
  await screen.findByText(/Couldn’t save your feedback/);
  expect(screen.getByDisplayValue("Keep this")).toBeTruthy();
  expect(screen.queryByText(/feedback saved/i)).toBeNull();
  expect(save).toHaveBeenCalledOnce();
});

it("retains the draft for an eligible student without a participant and retries after materialization", async () => {
  vi.spyOn(lessonNotes, "list").mockResolvedValueOnce({ ...roster, students: [{ ...roster.students[0], participantId: null }] })
    .mockResolvedValueOnce(roster);
  const save = vi.spyOn(lessonNotes, "save").mockRejectedValueOnce(
    new ApiError(409, "internal", { code: "NOTE_CONFLICT" })).mockResolvedValueOnce(saved);
  render(<LessonNotes lessonId={lessonId} guard={null} />);
  await open();
  expect(save).not.toHaveBeenCalled();
  type(saved.note.text);
  click("Save note");
  await screen.findByText(/This feedback has changed/);
  click("Check latest");
  await screen.findByText(/Latest saved note/);
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(saved.note.text);
  click("Save note");
  await screen.findByText("Feedback saved for An.");
  expect(save.mock.calls[1][1].participantId).toBe("An");
});

it("shows only read-only feedback, refetches on reopen, and renders multiline markup as text", async () => {
  const data = { id: lessonId, tutorNote: null };
  const long = "Tiến bộ\n<b>Đọc lại</b>" + "a".repeat(1900);
  const request = vi.fn().mockResolvedValueOnce(Response.json(data))
    .mockResolvedValueOnce(Response.json({ ...data, tutorNote: long }))
    .mockResolvedValueOnce(Response.json({ ...data, tutorNote: "Latest edit" }));
  vi.stubGlobal("fetch", request);
  const first = render(<TutorFeedback lessonId={lessonId} />);
  expect(screen.getByRole("status").textContent).toContain("Loading");
  await screen.findByText(/No feedback has been added/);
  first.unmount();
  const second = render(<TutorFeedback lessonId={lessonId} />);
  await screen.findByText(/Tiến bộ/);
  expect(second.container.textContent).toContain(long);
  expect(second.container.querySelector("textarea,button,input,b")).toBeNull();
  second.unmount();
  render(<TutorFeedback lessonId={lessonId} />);
  await screen.findByText("Latest edit");
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls[2][0]).toContain("/api/student/sessions/" + lessonId + "/note");
  expect(request.mock.calls[2][1].cache).toBe("no-store");
});

it("rejects a different lesson response and allows retry without disclosing server details", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ id: "other", tutorNote: "Secret" }))
    .mockResolvedValueOnce(Response.json({ error: "Secret" }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ id: lessonId, tutorNote: "Own feedback" })));
  render(<TutorFeedback lessonId={lessonId} />);
  await screen.findByRole("alert");
  expect(screen.queryByText("Secret")).toBeNull();
  click("Retry");
  await screen.findByRole("alert");
  expect(screen.queryByText("Secret")).toBeNull();
  click("Retry");
  await screen.findByText("Own feedback");
  expect(screen.queryByRole("button")).toBeNull();
});

it("will only replace an attendance revision for the exact acknowledged feedback change", async () => {
  const member = { studentId: "An", enrollmentId: "eAn", participantId: "An", note: null, noteUpdatedAt: null, attendanceStatus: "PENDING" };
  const original = { ...fixtures(new Date())[0], id: lessonId, revision: 1,
    source: { attendanceGuard: "original", revision: 1, participants: [member], delivered: false } };
  const latest = { ...original, revision: 2, source: { ...original.source, revision: 2,
    participants: [{ ...member, note: saved.note.text }] } };
  const edits = new Map([["eAn", saved]]);
  const service = { classes: [], list: vi.fn(), save: vi.fn(), detail: vi.fn().mockResolvedValue(latest) };
  expect(await reconcileFeedback(service, original, edits)).toBe(latest);
  for (const change of [{ attendanceGuard: "changed" }, { status: "COMPLETED" }]) {
    service.detail.mockResolvedValueOnce({ ...latest, source: { ...latest.source, ...change } });
    await expect(reconcileFeedback(service, original, edits)).rejects.toThrow("Attendance changed");
  }
  for (const change of [{ attendanceStatus: "ABSENT" }, { note: "Concurrent edit" }, { noteUpdatedAt: "other" }, { participantId: "other" }]) {
    service.detail.mockResolvedValueOnce({ ...latest, source: { ...latest.source,
      participants: [{ ...latest.source.participants[0], ...change }] } });
    await expect(reconcileFeedback(service, original, edits)).rejects.toThrow("Attendance changed");
  }
  service.detail.mockResolvedValueOnce({ ...latest, source: { ...latest.source, delivered: true } });
  await expect(reconcileFeedback(service, original, edits)).rejects.toThrow("Attendance changed");
  expect(service.save).not.toHaveBeenCalled();
});

it("keeps one inline editor at the first, middle and last rows of a 36-student roster", async () => {
  const students = Array.from({ length: 36 }, (_, i) => ({
    ...roster.students[0], studentName: "Student " + i, studentId: "s" + i, enrollmentId: "e" + i, participantId: "p" + i,
  }));
  const list = vi.spyOn(lessonNotes, "list").mockResolvedValue({ ...roster, students });
  const save = vi.spyOn(lessonNotes, "save");
  render(<LessonDetails lesson={{ id: lessonId, student: "Math", classId: "math", date: "2026-07-01",
    start: "09:00", end: "10:00", history: [], absentStudents: [],
    participants: students.map(s => ({ id: s.participantId, studentName: s.studentName })) }}
    onClose={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} onMakeup={vi.fn()} />);
  await screen.findByRole("columnheader", { name: "Feedback" });
  for (const i of [0, 17, 35]) {
    const button = screen.getByLabelText("Add note for Student " + i);
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    const editor = document.getElementById(button.getAttribute("aria-controls")!)!;
    expect(editor.closest("tr")).toBe(button.closest("tr")!.nextElementSibling);
    expect(editor.closest("td")!.colSpan).toBe(3);
    expect(document.activeElement).toBe(screen.getByLabelText("Feedback for Student " + i));
  }
  click("Cancel");
  expect(document.activeElement).toBe(screen.getByLabelText("Add note for Student 35"));
  expect(list).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
});

it("maps provisional marks to persisted IDs despite order changes and rejects unexpected price changes", async () => {
  const base = fixtures(new Date())[0];
  const a = { studentId: "An", enrollmentId: "eAn", participantId: null, note: null, noteUpdatedAt: null,
    attendanceStatus: "PENDING", unitRateSnapshot: null, effectiveRate: "17000" };
  const b = { ...a, studentId: "Mai", enrollmentId: "eMai", participantId: "p2" };
  const original = { ...base, revision: 1, source: { attendanceGuard: "original", revision: 1, participants: [a, b] },
    roster: [a, b].map(p => ({ ...base.roster[0], ...p, id: p.participantId ?? "new:" + p.enrollmentId })) };
  const created = { ...a, note: saved.note.text, participantId: "An", unitRateSnapshot: "17000" };
  const latest = { ...original, revision: 2, source: { attendanceGuard: "original", revision: 2, participants: [b, created] },
    roster: [original.roster[1], { ...original.roster[0], id: "An" }] };
  const service = { classes: [], save: vi.fn(), list: vi.fn(), detail: vi.fn().mockResolvedValue(latest) };
  const edits = new Map([["eAn", saved]]);
  const current = await reconcileFeedback(service, original, edits);
  const draft = { delivered: true, marks: { "new:eAn": "Present" as const, p2: "Absent" as const } };
  expect(remapDraft(original, current, draft)).toEqual({ delivered: true, marks: { An: "Present", p2: "Absent" } });
  expect(draft.marks["new:eAn"]).toBe("Present");
  created.unitRateSnapshot = "18000";
  await expect(reconcileFeedback(service, original, edits)).rejects.toThrow("Attendance changed");
});

it("accepts a new participant ID on first save and delivers the identical response text to the student", async () => {
  let persisted: string | null = null;
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes("/student/")) return Response.json({ id: lessonId, tutorNote: persisted });
    if (init.method === "PUT") {
      const input = JSON.parse(String(init.body));
      expect(input.participantId).toBeNull();
      persisted = input.text;
      return Response.json({ ...roster, students: [{ ...saved, note: { text: persisted } }] });
    }
    return Response.json({ ...roster, students: [{ ...roster.students[0], participantId: null }] });
  });
  vi.stubGlobal("fetch", fetchMock);
  const tutor = render(<LessonNotes lessonId={lessonId} guard={null} />);
  await open();
  const text = "Tiến bộ 🎹\n  Keep going! <strong>2 & 3</strong>\n" + "Học ".repeat(250).trim();
  type("  " + text + "  ");
  click("Save note");
  await screen.findByText("Feedback saved for An.");
  expect(document.activeElement).toBe(screen.getByLabelText("Edit note for An"));
  expect(screen.queryByRole("textbox")).toBeNull();
  tutor.unmount();
  render(<TutorFeedback lessonId={lessonId} />);
  await screen.findByText(/Tiến bộ/);
  expect(screen.getByText(/Tiến bộ/).textContent).toBe(text);
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("disables empty and normalized unchanged saves, renders the server time after saving and reopening", async () => {
  vi.spyOn(lessonNotes, "list").mockResolvedValue(roster);
  vi.spyOn(lessonNotes, "save").mockResolvedValue({ ...saved, noteUpdatedAt: "2026-12-27T05:35:00.000Z" });
  render(<LessonNotes lessonId={lessonId} guard={null} />);
  await open();
  const disabled = () => (screen.getByRole("button", { name: "Save note" }) as HTMLButtonElement).disabled;
  expect(disabled()).toBe(true);
  expect(screen.queryByText("Please enter your feedback.")).toBeNull();
  type(saved.note.text);
  expect(disabled()).toBe(false);
  click("Save note");
  const time = "Last updated · 27 Dec 2026, 12:35";
  expect((await screen.findByText(time)).closest(".pw-toastregion--inline")).toBeTruthy();
  click("Edit note for An");
  expect(screen.getByText(time)).toBeTruthy();
  type("  " + saved.note.text + "  ");
  expect(disabled()).toBe(true);
  type("Changed");
  expect(disabled()).toBe(false);
});

it("shows SELF feedback in Vietnam time and omits missing or invalid dates", async () => {
  for (const noteUpdatedAt of [null, "invalid", "2026-12-26T22:00:00Z"]) {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ id: lessonId, tutorNote: "Review", noteUpdatedAt })));
    const view = render(<TutorFeedback lessonId={lessonId} />);
    await screen.findByText("Review");
    if (noteUpdatedAt?.endsWith("Z")) expect(screen.getByText("Last updated · 27 Dec 2026, 05:00")).toBeTruthy();
    else expect(screen.queryByText(/Last updated|Invalid Date/)).toBeNull();
    view.unmount();
  }
});

it("limits an enrollment-specific 404 to the affected learner", async () => {
  vi.spyOn(lessonNotes, "list").mockResolvedValue(roster);
  vi.spyOn(lessonNotes, "save").mockRejectedValueOnce(new ApiError(404, "missing"));
  render(<LessonNotes lessonId={lessonId} guard={null} />);
  await open();
  type("Good");
  click("Save note");
  await screen.findByText(/Access or enrollment changed/);
  const disabled = () => (screen.getByRole("button", { name: "Save note" }) as HTMLButtonElement).disabled;
  expect(disabled()).toBe(true);
  click("Add note for Mai");
  click("Discard changes");
  type("Great");
  expect(disabled()).toBe(false);
});

it("retains the open feedback draft across attendance save and permits editing on a billed row", async () => {
  vi.spyOn(lessonNotes, "list").mockResolvedValue(roster);
  const save = vi.spyOn(lessonNotes, "save").mockResolvedValue(saved);
  const now = new Date(2026, 5, 16, 18);
  const base = fixtures(now).find(l => l.roster.length > 1)!;
  const lesson = { ...base, id: lessonId, date: "2026-06-15", status: "Scheduled" as const,
    roster: roster.students.map(s => ({ ...base.roster[0], id: s.studentId, studentId: s.studentId,
      name: s.studentName, enrollmentId: s.enrollmentId, mark: "Pending" as const, linkedMakeUp: undefined })) };
  const billed = { ...lesson, roster: lesson.roster.map(p => ({ ...p, source: {
    markLockReason: "FINANCIAL_CONFLICT", prepaidRemaining: null,
  } })) };
  const service = { classes: vi.fn(), list: vi.fn(), detail: vi.fn(), save: vi.fn().mockResolvedValue(billed) };
  const props = { now, service, onSaved: vi.fn(), back: vi.fn(), reload: vi.fn() };
  const view = render(<LessonDetail lesson={lesson} {...props} />);
  await open();
  type(saved.note.text);
  click("Mark remaining students present");
  click("Save attendance");
  await waitFor(() => expect(props.onSaved).toHaveBeenCalledWith(billed));
  view.rerender(<LessonDetail lesson={billed} {...props} />);
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(saved.note.text);
  click("Save note");
  await screen.findByText("Feedback saved for An.");
  expect(save).toHaveBeenCalledOnce();
  expect(service.save).toHaveBeenCalledOnce();
});
