import { useServerAction } from "../../hooks/use-server-query";
import { useState } from "react";

import { Banner, Button, Dialog } from "../../components/ui";
import { generateClassCode, updateClass, type ClassItem } from "../../services/class-service";

type ClassCodeDialogProps = {
  cls: ClassItem;
  onChange: (updated: ClassItem) => void;
  onClose: () => void;
};

/** The tutor's side of "Join by code": create, copy or replace the code of one class. */
export function ClassCodeDialog({ cls, onChange, onClose }: ClassCodeDialogProps) {
  const mutate = useServerAction([["class-detail", cls.id], ["classes"]]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const [replacing, setReplacing] = useState(false);

  const code = cls.publicCode;

  async function run(action: () => Promise<ClassItem>) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      onChange(await mutate(action));
      setReplacing(false);
      setCopy("idle");
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : "Try again in a moment.");
    } finally {
      setSaving(false);
    }
  }

  async function copyCode(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  const generate = () => run(() => generateClassCode(cls.id));

  return (
    <Dialog
      open
      size="sm"
      title="Class code"
      description={`Students enter this code under "Join by code" to find and enroll in ${cls.name}.`}
      onClose={onClose}
      footer={
        replacing ? (
          <>
            <Button variant="secondary" onClick={() => setReplacing(false)}>
              Keep current code
            </Button>
            <Button variant="danger-solid" loading={saving} onClick={generate}>
              Replace code
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              Done
            </Button>
            {code ? (
              <Button icon={copy === "copied" ? "check" : "copy"} onClick={() => copyCode(code)}>
                {copy === "copied" ? "Copied" : "Copy code"}
              </Button>
            ) : (
              <Button loading={saving} onClick={generate}>
                Generate code
              </Button>
            )}
          </>
        )
      }
    >
      <div style={{ display: "grid", gap: "var(--space-4)" }}>
        {error && (
          <Banner tone="danger" title="Could not update the class">
            {error}
          </Banner>
        )}

        {code ? (
          <div className="class-code">
            <output className="class-code__value" aria-label="Class code">
              {code}
            </output>
            {!replacing && (
              <Button variant="ghost" size="sm" icon="repeat" onClick={() => setReplacing(true)}>
                Replace with a new code
              </Button>
            )}
          </div>
        ) : (
          <p>This class has no code yet.</p>
        )}

        {copy === "failed" && (
          <Banner tone="warning">Couldn't copy automatically. Select the code and copy it.</Banner>
        )}

        {replacing && (
          <Banner tone="warning" title="Replace this code?">
            The current code stops working right away. Students who already enrolled stay in the class.
          </Banner>
        )}

        {!replacing && !cls.selfEnrollmentEnabled && (
          <Banner
            tone="warning"
            title="Self-enrollment is off"
            action={
              <Button
                variant="secondary"
                size="sm"
                disabled={saving}
                onClick={() => run(() => updateClass(cls.id, { selfEnrollmentEnabled: true }))}
              >
                Turn on
              </Button>
            }
          >
            Students can't use the code until you turn it on.
          </Banner>
        )}

        {!replacing && cls.status === "DRAFT" && (
          <Banner
            tone="warning"
            title="This class is a draft"
            action={
              <Button
                variant="secondary"
                size="sm"
                disabled={saving}
                onClick={() => run(() => updateClass(cls.id, { status: "PUBLISHED" }))}
              >
                Publish
              </Button>
            }
          >
            Students can't use the code until you publish the class.
          </Banner>
        )}
      </div>
    </Dialog>
  );
}
