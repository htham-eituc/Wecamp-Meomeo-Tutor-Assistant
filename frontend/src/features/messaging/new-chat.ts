import { GROUP_MIN_RECIPIENTS } from "./constants";
import type { CreateConversationInput, SelectableStudent } from "./types";

export type ChatMode = "NONE" | "DIRECT" | "GROUP";

/** One student is a direct chat, GROUP_MIN_RECIPIENTS or more is a group chat. */
export function chatModeFor(selectedCount: number): ChatMode {
  if (selectedCount >= GROUP_MIN_RECIPIENTS) return "GROUP";
  if (selectedCount === 1) return "DIRECT";
  return "NONE";
}

export function startChatLabel(selectedCount: number): string {
  return chatModeFor(selectedCount) === "GROUP" ? "Start group chat" : "Start chat";
}

/** "Mai Tran" and "Leo Pham" become "Mai, Leo". */
export function defaultGroupName(names: readonly string[]): string {
  return names
    .map((name) => name.trim().split(/\s+/)[0])
    .filter((first) => first)
    .join(", ");
}

/** Why a new chat cannot be created, or null when it can. Used by the mock service as the backend would. */
export function validateNewChat(
  input: CreateConversationInput,
  students: readonly SelectableStudent[],
): string | null {
  const ids = [...new Set(input.studentIds)];
  if (chatModeFor(ids.length) === "NONE") return "Choose at least one student.";
  for (const id of ids) {
    const student = students.find((item) => item.id === id);
    if (!student) return "One of the students could not be found.";
    if (!student.linked) return `${student.name} is not linked yet and cannot be chatted with.`;
  }
  return null;
}
