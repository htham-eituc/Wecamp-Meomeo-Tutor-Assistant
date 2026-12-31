import { ApiError } from "../../services/api";
import type { Draft, Lesson } from "../attendance/rules";
import type { AttendanceService } from "../attendance/service";
import type { NoteStudent } from "../../services/lesson-note-service";

export async function reconcileFeedback(service: AttendanceService, original: Lesson, edits: Map<string, NoteStudent>) {
  if (!edits.size) return original;
  const changed = new ApiError(409, "Attendance changed. Review the latest lesson before saving.", { code: "STALE_REVISION" });
  let latest;
  try {
    latest = await service.detail(original.id);
  } catch {
    throw new Error("Could not refresh attendance. Your marks are still here. Please retry.");
  }
  if (!latest?.source || !original.source || latest.id !== original.id ||
      original.revision !== original.source.revision || latest.revision !== latest.source.revision) throw changed;

  // Accept only acknowledged changes to the corresponding participant's note.
  // Compare all other fields, including marks, locks, pricing and lesson status.
  const remaining = new Set(edits.keys());
  const participants = original.source.participants.map(p => {
    const edit = edits.get(p.enrollmentId);
    if (!edit) return p;
    if (!edit.note || !edit.participantId || edit.studentId !== p.studentId ||
        (p.participantId !== null && edit.participantId !== p.participantId)) throw changed;
    remaining.delete(p.enrollmentId);
    if (p.participantId === null) {
      // WM-54 resolves this provisional price before materializing the snapshot.
      return { ...p, participantId: edit.participantId, unitRateSnapshot: p.effectiveRate, note: edit.note.text, noteUpdatedAt: edit.noteUpdatedAt };
    }
    return { ...p, note: edit.note.text, noteUpdatedAt: edit.noteUpdatedAt };
  });
  // Persisted participants can move ahead of provisional ones in the DTO.
  const order = (a: { enrollmentId: string }, b: { enrollmentId: string }) => a.enrollmentId.localeCompare(b.enrollmentId);
  const expected = { ...original.source, revision: latest.source.revision, participants: participants.toSorted(order) };
  const received = { ...latest.source, participants: latest.source.participants.toSorted(order) };
  if (remaining.size || JSON.stringify(expected) !== JSON.stringify(received)) throw changed;
  return latest;
}

// Keep the on-screen draft keyed to the original roster until attendance succeeds.
export function remapDraft(original: Lesson, latest: Lesson, draft: Draft): Draft {
  if (original === latest) return draft;
  const previous = new Map(original.roster.map(p => [p.enrollmentId, p]));
  const marks: Draft["marks"] = {};
  const changed = new ApiError(409, "The roster changed.", { code: "INVALID_ROSTER" });
  for (const p of latest.roster) {
    const old = previous.get(p.enrollmentId);
    if (!old || old.studentId !== p.studentId || !draft.marks[old.id] || marks[p.id]) throw changed;
    marks[p.id] = draft.marks[old.id];
    previous.delete(p.enrollmentId);
  }
  if (previous.size) throw changed;
  return { marks, delivered: draft.delivered };
}
