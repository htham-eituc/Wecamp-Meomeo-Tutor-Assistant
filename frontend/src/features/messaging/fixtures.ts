import type { ConversationKind, ConversationMember, CurrentUser, Message, SelectableStudent } from "./types";

export const FLAKY_ATTACHMENT_ID = "att-flaky";

/** The people and classes the messaging mock is built from. The real API replaces this. */
export type Directory = {
  classes: { id: string; name: string; tutorName: string }[];
  students: SelectableStudent[];
};

export const FIXTURE_DIRECTORY: Directory = {
  classes: [
    { id: "ielts", name: "IELTS speaking 6.5", tutorName: "Hoa Nguyen" },
    { id: "piano", name: "Piano grade 3", tutorName: "Hoa Nguyen" },
    { id: "maths", name: "Maths revision", tutorName: "Hoa Nguyen" },
  ],
  students: [
    { id: "person-linh", name: "Linh Tran", linked: true },
    { id: "person-minh", name: "Minh Pham", linked: true },
    { id: "person-mai", name: "Mai Le", linked: true },
    { id: "person-leo", name: "Leo Vo", linked: true },
    { id: "person-bao", name: "Bao Do", linked: false },
  ],
};

export type SeedConversation = {
  id: string;
  kind: ConversationKind;
  name: string;
  classId: string | null;
  members: ConversationMember[];
  /** Minutes before now that the user last read the thread, null when never. */
  readMinutesAgo: number | null;
};

const MINUTE = 60_000;

/** Conversations and messages for a signed-in user. Times are relative to `now`. */
export function createSeed(user: CurrentUser, now: Date, directory: Directory) {
  const me: ConversationMember = { id: user.id, name: user.name, role: user.role };
  const isTutor = user.role === "TUTOR";
  const tutor: ConversationMember = {
    id: "person-tutor",
    name: directory.classes[0]?.tutorName ?? "Hoa Nguyen",
    role: "TUTOR",
  };

  const linked = directory.students.filter((student) => student.linked);
  const asMember = (student: SelectableStudent): ConversationMember => ({ id: student.id, name: student.name, role: "STUDENT" });
  // A student sees classmates from fixtures. A tutor sees their own students.
  const classmates = (isTutor ? directory.students : FIXTURE_DIRECTORY.students).slice(0, 3).map(asMember);
  const classOthers = isTutor ? classmates : [tutor, ...classmates.slice(0, 2)];
  const directOther = isTutor ? linked[0] && asMember(linked[0]) : tutor;
  const groupOthers = isTutor
    ? linked.slice(-2).map(asMember)
    : [asMember(FIXTURE_DIRECTORY.students[0]), asMember(FIXTURE_DIRECTORY.students[1])];

  const conversations: SeedConversation[] = directory.classes.map((item, index) => ({
    id: `conv-${item.id}`,
    kind: "CLASS",
    name: item.name,
    classId: item.id,
    members: [me, ...classOthers],
    readMinutesAgo: [90, 20, null][index] ?? null,
  }));
  if (directOther) {
    conversations.push({ id: "conv-direct", kind: "DIRECT", name: directOther.name, classId: null, members: [me, directOther], readMinutesAgo: 600 });
  }
  if (groupOthers.length >= 2) {
    conversations.push({
      id: "conv-group",
      kind: "GROUP",
      name: groupOthers.map((member) => member.name.split(/\s+/)[0]).join(", "),
      classId: null,
      members: [me, ...groupOthers],
      readMinutesAgo: 300,
    });
  }

  const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * MINUTE).toISOString();
  let counter = 0;
  const entry = (
    conversationId: string,
    sender: ConversationMember,
    body: string,
    minutesAgo: number,
    attachment: Message["attachment"] = null,
  ): Message => {
    counter += 1;
    return {
      id: `msg-seed-${counter}`,
      conversationId,
      clientRequestId: `seed-request-${counter}`,
      senderId: sender.id,
      senderName: sender.name,
      body,
      attachment,
      createdAt: at(minutesAgo),
    };
  };

  const messages: Message[] = [];
  const first = conversations.find((item) => item.kind === "CLASS");
  const second = conversations.filter((item) => item.kind === "CLASS")[1];
  if (first) {
    const [a, b] = [classOthers[0] ?? me, classOthers[1] ?? classOthers[0] ?? me];
    messages.push(
      entry(first.id, me, "Please record yourself answering part 2 before Thursday.", 300),
      entry(first.id, b, "Is it fine to record on my phone?", 150),
      entry(first.id, me, "Yes, a phone is fine. Keep it under two minutes.", 140),
      entry(first.id, a, "Here is my cue card from today.", 40, { id: "att-cue-card", fileName: "cue-card.png", mimeType: "image/png" }),
      entry(first.id, a, "I am not sure about my last answer.", 38),
    );
  }
  if (second) {
    messages.push(
      entry(second.id, me, "Remember to practise the C major scale daily.", 60),
      entry(second.id, classOthers[1] ?? classOthers[0] ?? me, "Will do. Thank you.", 25),
    );
  }
  if (directOther) {
    messages.push(
      entry("conv-direct", directOther, "Good evening. Could we move Friday's lesson to 6 pm?", 700),
      entry("conv-direct", me, "Yes, that works. I will update the calendar.", 650),
      entry("conv-direct", directOther, "Thank you. I have a question about page 14.", 12, { id: FLAKY_ATTACHMENT_ID, fileName: "page-14.jpg", mimeType: "image/jpeg" }),
    );
  }
  if (groupOthers.length >= 2) {
    messages.push(
      entry("conv-group", me, "This group is for the weekend workshop.", 320),
      entry("conv-group", groupOthers[0], "Great, what should we bring?", 200),
      entry("conv-group", groupOthers[1], "Pencils and the worksheet.", 190),
    );
  }

  return { conversations, messages, directOther, tutor };
}
