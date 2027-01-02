import { chatServiceId } from "./queries";
import { useServerQuery, useServerAction } from "../../hooks/use-server-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { Avatar, Banner, Button, ConfirmDialog, Dialog, TextField } from "../../components/ui";
import { MediaGrid } from "./media-grid";
import { kindLabel } from "./messages";
import type { MessagingService } from "./messaging-service";
import { StudentPicker } from "./student-picker";
import { studentProfilePath } from "./student-profile-path";
import type { Conversation, CurrentUser } from "./types";
import { TutorProfileButton } from '../profile/tutor-profile-button';

type Props = {
  service: MessagingService;
  conversation: Conversation;
  currentUser: CurrentUser;
  /** Phone: returns to the thread. */
  onBack?: () => void;
  /** Desktop: closes the panel. */
  onClose?: () => void;
  onChanged: () => void;
  onLeft: () => void;
};

function AddMembersDialog({ service, conversation, onClose, onDone }: { service: MessagingService; conversation: Conversation; onClose: () => void; onDone: () => void }) {
  const query = useServerQuery(["chat", "students", chatServiceId(service)], () => service.listSelectableStudents());
  const inGroup = new Set(conversation.members.map(member => member.id));
  const students = (query.data ?? []).filter(student => !inGroup.has(student.id));
  const loaded = query.isSuccess;
  const mutate = useServerAction([["chat", "conversations"]]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [actionError, setError] = useState("");
  const error = actionError || (query.isError ? "Could not load students." : "");
  const [busy, setBusy] = useState(false);

  async function add() {
    setBusy(true);
    setError("");
    try {
      await mutate(() => service.addMembers(conversation.id, selectedIds));
      onDone();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not add members.");
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      title="Add members"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={selectedIds.length === 0} loading={busy} onClick={add}>
            Add to group
          </Button>
        </>
      }
    >
      <div className="msg-dialog-body">
        {!loaded && !error && <p role="status">Loading students...</p>}
        {loaded && students.length === 0 && <p className="msg-hint">Everyone is already in this group.</p>}
        {loaded && students.length > 0 && (
          <StudentPicker
            label="Add to group"
            students={students}
            selectedIds={selectedIds}
            onToggle={(id) => setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))}
          />
        )}
        {error && (
          <Banner tone="danger" title="Could not add members">
            {error}
          </Banner>
        )}
      </div>
    </Dialog>
  );
}

export function InfoPanel({ service, conversation, currentUser, onBack, onClose, onChanged, onLeft }: Props) {
  const mutate = useServerAction([["chat", "conversations"], ["chat", "unread", chatServiceId(service)], ["chat", "search", chatServiceId(service)]]);
  const isTutor = currentUser.role === "TUTOR";
  const isGroup = conversation.kind === "GROUP";
  const [name, setName] = useState(conversation.name);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [leaving, setLeaving] = useState(false);

  async function rename() {
    setSaving(true);
    setError("");
    try {
      await mutate(() => service.renameConversation(conversation.id, name));
      onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not rename the group.");
    }
    setSaving(false);
  }

  async function leave() {
    try {
      await mutate(() => service.leaveConversation(conversation.id));
      setLeaving(false);
      onLeft();
    } catch (failure) {
      setLeaving(false);
      setError(failure instanceof Error ? failure.message : "Could not leave the group.");
    }
  }

  return (
    <aside className="msg-info" aria-label="Conversation info">
      <header className="msg-info__header">
        {onBack && (
          <Button variant="ghost" size="sm" icon="chevron-left" onClick={onBack}>
            Back
          </Button>
        )}
        <h2 className="msg-info__title">Conversation info</h2>
        {onClose && <Button variant="ghost" size="sm" iconOnly icon="x" aria-label="Close info panel" onClick={onClose} />}
      </header>
      <div className="msg-info__body">
        <div className="msg-info__identity">
          <Avatar name={conversation.name} avatarPath={conversation.avatarPath} size="lg" />
          <p className="msg-info__name">{conversation.name}</p>
          <p className="msg-hint">{kindLabel(conversation.kind)}</p>
        </div>

        {error && (
          <Banner tone="danger" onDismiss={() => setError("")}>
            {error}
          </Banner>
        )}

        {isGroup && isTutor && (
          <form
            className="msg-info__rename"
            onSubmit={(event) => {
              event.preventDefault();
              void rename();
            }}
          >
            <TextField label="Group name" value={name} onChange={(event) => setName(event.target.value)} />
            <Button type="submit" variant="secondary" size="sm" loading={saving} disabled={name.trim() === "" || name.trim() === conversation.name}>
              Save name
            </Button>
          </form>
        )}

        <section className="msg-info__section" aria-labelledby={`members-${conversation.id}`}>
          <h3 className="msg-info__heading" id={`members-${conversation.id}`}>
            Members ({conversation.members.length})
          </h3>
          <ul className="msg-members">
            {conversation.members.map((member) => (
              <li key={member.id} className="msg-members__row">
                {!isTutor && member.role === 'TUTOR' ? <TutorProfileButton tutorId={member.id} name={member.name} avatarPath={member.avatarPath} label /> : <>
                <Avatar name={member.name} avatarPath={member.avatarPath} size="sm" />
                <span className="msg-members__name">
                  {member.name}
                  {member.id === currentUser.id && " (you)"}
                </span>
                </>}
                <span className="msg-hint">{member.role === "TUTOR" ? "Tutor" : "Student"}</span>
                {isTutor && member.role === "STUDENT" && (
                  <Link to={studentProfilePath(member.id)} className="msg-members__link" aria-label={`View profile of ${member.name}`}>
                    View profile
                  </Link>
                )}
              </li>
            ))}
          </ul>
          {isGroup && isTutor && (
            <Button variant="secondary" size="sm" icon="plus" onClick={() => setAdding(true)}>
              Add members
            </Button>
          )}
        </section>

        <MediaGrid service={service} conversationId={conversation.id} version={conversation.lastMessageAt} />

        {isGroup && (
          <Button variant="danger" onClick={() => setLeaving(true)}>
            Leave group
          </Button>
        )}
      </div>

      {adding && (
        <AddMembersDialog
          service={service}
          conversation={conversation}
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            onChanged();
          }}
        />
      )}
      {leaving && (
        <ConfirmDialog
          open
          title="Leave this group?"
          body="You will stop seeing it. The history stays for the other members."
          confirmLabel="Leave group"
          tone="danger"
          onConfirm={() => void leave()}
          onCancel={() => setLeaving(false)}
        />
      )}
    </aside>
  );
}
