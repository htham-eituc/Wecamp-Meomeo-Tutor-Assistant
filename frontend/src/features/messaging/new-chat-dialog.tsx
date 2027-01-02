import { chatServiceId } from "./queries";
import { useServerQuery, useServerAction } from "../../hooks/use-server-query";
import { useState } from "react";

import { Banner, Button, Dialog, TextField } from "../../components/ui";
import type { MessagingService } from "./messaging-service";
import { chatModeFor, startChatLabel } from "./new-chat";
import { StudentPicker } from "./student-picker";
import type { Conversation } from "./types";

type Props = {
  service: MessagingService;
  onClose: () => void;
  onStarted: (conversation: Conversation) => void;
};

export function NewChatDialog({ service, onClose, onStarted }: Props) {
  const query = useServerQuery(["chat", "students", chatServiceId(service)], () => service.listSelectableStudents());
  const students = query.data ?? [];
  const status = query.isError ? "error" : query.isPending ? "loading" : "ready";
  const mutate = useServerAction([["chat", "conversations"], ["chat", "unread", chatServiceId(service)]]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [groupName, setGroupName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const mode = chatModeFor(selectedIds.length);

  function toggle(id: string) {
    setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function start() {
    setBusy(true);
    setError("");
    try {
      onStarted(await mutate(() => service.createConversation({ studentIds: selectedIds, name: mode === "GROUP" ? groupName : "" })));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not start the chat.");
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      title="New chat"
      description="Choose one student for a direct chat, or two or more for a group chat."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={mode === "NONE"} loading={busy} onClick={start}>
            {startChatLabel(selectedIds.length)}
          </Button>
        </>
      }
    >
      <div className="msg-dialog-body">
        {status === "loading" && <p role="status">Loading students...</p>}
        {status === "error" && (
          <Banner
            tone="danger"
            title="Could not load students"
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {

                  void query.refetch();
                }}
              >
                Retry
              </Button>
            }
          />
        )}
        {status === "ready" && students.length === 0 && <p className="msg-hint">You have no students yet.</p>}
        {status === "ready" && students.length > 0 && (
          <StudentPicker label="To:" students={students} selectedIds={selectedIds} onToggle={toggle} />
        )}
        {mode === "GROUP" && (
          <TextField
            label="Group name"
            hint="Optional. Leave it empty to use the first names."
            value={groupName}
            onChange={(event) => setGroupName(event.target.value)}
          />
        )}
        {error && (
          <Banner tone="danger" title="Could not start the chat">
            {error}
          </Banner>
        )}
      </div>
    </Dialog>
  );
}
