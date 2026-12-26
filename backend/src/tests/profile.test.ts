import { test } from "node:test";
import assert from "node:assert/strict";
import { isValidTimeZone, parseProfileInput, PROFILE_LIMITS } from "../services/profile-service.js";

const ME = "11111111-1111-4111-8111-111111111111";
const parse = (body: Record<string, unknown>, role: "TUTOR" | "STUDENT" = "TUTOR") =>
  parseProfileInput(body, ME, role);

test("a name is trimmed, and must be two characters with a letter", () => {
  assert.deepEqual(parse({ fullName: "  Nguyễn An  " }).value, { fullName: "Nguyễn An" });
  assert.equal(parse({ fullName: "" }).errors.fullName, "Enter your name.");
  assert.equal(parse({ fullName: "  " }).errors.fullName, "Enter your name.");
  assert.match(parse({ fullName: "7" }).errors.fullName!, /at least 2 characters/);
  assert.match(parse({ fullName: "123" }).errors.fullName!, /at least 2 characters/);
  assert.match(parse({ fullName: "a".repeat(PROFILE_LIMITS.fullName + 1) }).errors.fullName!, /100 characters or fewer/);
  assert.equal(parse({ fullName: 42 }).errors.fullName, "Enter your name.");
});

test("an avatar path is accepted only inside the owner's own folder", () => {
  assert.deepEqual(parse({ avatarPath: `${ME}/1700000000-ab12cd.webp` }).value,
    { avatarPath: `${ME}/1700000000-ab12cd.webp` });

  // Clearing the picture is a normal edit.
  assert.deepEqual(parse({ avatarPath: null }).value, { avatarPath: null });
  assert.deepEqual(parse({ avatarPath: "   " }).value, { avatarPath: null });

  const rejected = [
    "22222222-2222-4222-8222-222222222222/photo.webp", // someone else's folder
    `/${ME}/photo.webp`,
    `${ME}/../22222222/photo.webp`,
    "photo.webp",
    `${ME}/${"a".repeat(PROFILE_LIMITS.avatarPath)}.webp`,
  ];
  for (const avatarPath of rejected) {
    assert.equal(parse({ avatarPath }).errors.avatarPath, "Invalid image path.", avatarPath);
    assert.deepEqual(parse({ avatarPath }).value, {}, avatarPath);
  }
  assert.equal(parse({ avatarPath: 7 }).errors.avatarPath, "Must be text.");
});

test("free text is trimmed, blanks clear the field, and the caps are enforced", () => {
  assert.deepEqual(parse({ bio: "  Dạy Toán 9 năm.  " }).value, { bio: "Dạy Toán 9 năm." });
  assert.deepEqual(parse({ bio: "   " }).value, { bio: null });
  assert.deepEqual(parse({ bio: null }).value, { bio: null });
  assert.match(parse({ bio: "a".repeat(PROFILE_LIMITS.bio + 1) }).errors.bio!, /2000 characters or fewer/);
  assert.match(parse({ credentialSummary: "a".repeat(PROFILE_LIMITS.credentialSummary + 1) })
    .errors.credentialSummary!, /1000 characters or fewer/);
});

test("only a tutor may set credentials", () => {
  assert.deepEqual(parse({ credentialSummary: "Thạc sĩ Toán" }, "TUTOR").value,
    { credentialSummary: "Thạc sĩ Toán" });
  const student = parse({ credentialSummary: "Thạc sĩ Toán" }, "STUDENT");
  assert.equal(student.errors.credentialSummary, "Only a tutor profile has credentials.");
  assert.deepEqual(student.value, {});
});

test("the time zone must be a real IANA zone", () => {
  assert.ok(isValidTimeZone("Asia/Ho_Chi_Minh"));
  assert.ok(!isValidTimeZone("Asia/Saigon_City"));
  assert.deepEqual(parse({ timeZone: " Asia/Ho_Chi_Minh " }).value, { timeZone: "Asia/Ho_Chi_Minh" });
  assert.equal(parse({ timeZone: "Mars/Olympus" }).errors.timeZone, "Choose a valid time zone.");
  assert.equal(parse({ timeZone: "" }).errors.timeZone, "Choose a valid time zone.");
});

test("identity and role are never edited here, and unknown fields are ignored", () => {
  assert.equal(parse({ role: "TUTOR" }, "STUDENT").errors.role, "This cannot be changed.");
  assert.equal(parse({ id: "someone-else" }).errors.id, "This cannot be changed.");
  const untouched = parse({ createdAt: "2020-01-01", nickname: "mèo" });
  assert.deepEqual(untouched.value, {});
  assert.deepEqual(untouched.errors, {});
});

test("a patch carries only the fields it sends", () => {
  const { value, errors } = parse({ fullName: "Lan", bio: "Xin chào" });
  assert.deepEqual(errors, {});
  assert.deepEqual(value, { fullName: "Lan", bio: "Xin chào" });
  assert.ok(!("timeZone" in value));
  assert.ok(!("avatarPath" in value));
});
