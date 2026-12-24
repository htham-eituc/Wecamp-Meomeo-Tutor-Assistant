import { useEffect, useState } from "react";

import { Banner, Button, Dialog, TextField } from "../../components/ui";
import type { MessagingService } from "./messaging-service";
import { chatModeFor, startChatLabel } from "./new-chat";
import { StudentPicker } from "./student-picker";
import type { Conversation, SelectableStudent } from "./types";

type Props = {
  service: MessagingService;
  onClose: () => void;
  onStarted: (conversation: Conversation) => void;
};

export function NewChatDialog({ service, onClose, onStarted }: Props) {
  const [students, setStudents] = useState<SelectableStudent[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [groupName, setGroupName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    service
      .listSelectableStudents()
      .then((data) => {
        if (cancelled) return;
        setStudents(data);
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [service, attempt]);

  const mode = chatModeFor(selectedIds.length);

  function toggle(id: string) {
    setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function start() {
    setBusy(true);
    setError("");
    try {
      onStarted(await service.createConversation({ studentIds: selectedIds, name: mode === "GROUP" ? groupName : "" }));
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
                  setStatus("loading");
                  setAttempt((value) => value + 1);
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
