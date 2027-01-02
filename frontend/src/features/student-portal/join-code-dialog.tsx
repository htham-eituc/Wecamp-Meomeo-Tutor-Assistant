import { useServerRead } from "../../hooks/use-server-query";
import { useState, type FormEvent } from "react";

import { Banner, Button, Dialog, TextField } from "../../components/ui";
import { findClassByPublicCode, type StudentClassItem } from "./student-portal-service";

type JoinCodeDialogProps = {
  onFound: (item: StudentClassItem) => void;
  onClose: () => void;
};

export function JoinCodeDialog({ onFound, onClose }: JoinCodeDialogProps) {
  const read = useServerRead();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [notFound, setNotFound] = useState(false);
  const [searching, setSearching] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) {
      setError("Enter the class code your tutor shared with you.");
      return;
    }

    setSearching(true);
    setError(undefined);
    setNotFound(false);
    try {
      const match = await read(["student-class-code", trimmed], () => findClassByPublicCode(trimmed));
      if (!match) {
        setNotFound(true);
        return;
      }
      onFound(match);
    } catch {
      setError("Could not look up that code. Try again.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <Dialog
      open
      size="sm"
      title="Join class by code"
      description="Enter the public class code shared by your tutor to review details before enrolling."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="join-code-form" loading={searching}>
            Find class
          </Button>
        </>
      }
    >
      <form id="join-code-form" noValidate onSubmit={handleSubmit} className="student-join-form">
        <TextField
          label="Class code *"
          placeholder="e.g. K7MPX2QA"
          hint="Capital or small letters both work."
          value={code}
          error={error}
          onChange={(event) => {
            setCode(event.target.value);
            setError(undefined);
            setNotFound(false);
          }}
        />
        {notFound && (
          <Banner tone="warning" title="Class not found">
            Check the code and try again, or ask your tutor to confirm the class is open for enrollment.
          </Banner>
        )}
      </form>
    </Dialog>
  );
}
