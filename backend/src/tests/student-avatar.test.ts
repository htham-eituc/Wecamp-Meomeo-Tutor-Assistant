import { test } from "node:test";
import assert from "node:assert/strict";
import { serializeStudent } from "../services/student-service.js";
import { serializeStudentClass } from "../services/student-class-service.js";

test("student responses include the linked profile picture or null", () => {
  const row = { id: "student", fullName: "An", _count: { access: 1 }, invitations: [], access: [{ user: { avatarPath: "an/picture.webp" } }] } as unknown as Parameters<typeof serializeStudent>[0];
  assert.equal(serializeStudent(row).avatarPath, "an/picture.webp");
  assert.equal(serializeStudent({ ...row, access: [] }).avatarPath, null);
  assert.equal("access" in serializeStudent(row), false);
});

test("class responses expose the tutor picture without exposing the tutor profile", () => {
  const row = { id: "class", tutorId: 'tutor', tutor: { fullName: "Tutor", avatarPath: "tutor/picture.webp" }, recurringSchedules: [], pricingTerms: [] } as unknown as Parameters<typeof serializeStudentClass>[0];
  const result = serializeStudentClass(row, 0, null, new Date("2026-12-26"));
  assert.equal(result.tutorAvatarPath, "tutor/picture.webp");
  assert.equal(result.tutorId, 'tutor');
  assert.equal("tutor" in result, false);
  assert.equal(serializeStudentClass({ ...row, tutor: { fullName: "Tutor", avatarPath: null } }, 0, null, new Date("2026-12-26")).tutorAvatarPath, null);
});
