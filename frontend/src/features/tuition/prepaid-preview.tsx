import { useState, type FormEvent } from "react";
import { Badge, Button, Card, Dialog, Select, StatCard, Table, TextField } from "../../components/ui";
import { formatDMY, parseISO, toISO } from "../../lib/date";

const reasons = {
  opening: "Opening balance",
  credit: "Manual credit",
  adjustment: "Manual adjustment",
  consumption: "Lesson consumption",
};
type Reason = keyof typeof reasons;
type Entry = { id: string; on: string; reason: Reason; delta: number; description: string };

export function PrepaidPreview() {
  const today = toISO(new Date());
  const [entries, setEntries] = useState<Entry[]>([
    { id: "used", on: today, reason: "consumption", delta: -1, description: "Completed lesson" },
    { id: "opening", on: today, reason: "opening", delta: 3, description: "Initial prepaid sessions" },
  ]);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<"credit" | "adjustment">("credit");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const delta = Number(amount);
  const balance = entries.reduce((sum, entry) => sum + entry.delta, 0);
  const credited = entries.filter((entry) => entry.reason === "opening" || entry.reason === "credit").reduce((sum, entry) => sum + entry.delta, 0);
  const used = -entries.filter((entry) => entry.reason === "consumption").reduce((sum, entry) => sum + entry.delta, 0);
  const invalid = !Number.isSafeInteger(delta) || delta === 0 || (reason === "credit" && delta < 0) || balance + delta < 0;

  function startEntry(kind: "credit" | "adjustment") {
    setReason(kind);
    setAmount("");
    setDescription("");
    setOpen(true);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (invalid || (reason === "adjustment" && !description.trim())) return;
    const entry = { id: crypto.randomUUID(), on: today, reason, delta, description: description.trim() };
    setEntries((current) => [entry, ...current]);
    setOpen(false);
  }

  return (
    <Card as="section" className="tuition-stack" role="tabpanel" id="tutor-tuition-panel-prepaid" aria-labelledby="tutor-tuition-tab-prepaid">
      <div className="tuition-section-heading">
        <div><h2>Prepaid sessions</h2><p className="tuition-muted">Lê Khánh Linh · English 1-on-1</p></div>
        <div className="tuition-prepaid-actions">
          <Button variant="secondary" onClick={() => startEntry("adjustment")}>Adjust balance</Button>
          <Button icon="plus" onClick={() => startEntry("credit")}>Add credits</Button>
        </div>
      </div>
      <div className="tuition-stats">
        <StatCard label="Credited" value={String(credited)} />
        <StatCard label="Used" value={String(used)} />
        <StatCard label="Remaining sessions" value={String(balance)} tone="accent" />
      </div>
      {balance === 0 && <div><Badge tone="warning">No prepaid sessions left</Badge></div>}
      <Table rowKey="id" caption="Prepaid session history" rows={entries} columns={[
        { key: "on", header: "Date", render: (entry) => formatDMY(parseISO(entry.on)) },
        { key: "reason", header: "Entry", render: (entry) => reasons[entry.reason] },
        { key: "delta", header: "Sessions", align: "right", render: (entry) => entry.delta > 0 ? `+${entry.delta}` : entry.delta },
        { key: "description", header: "Description", render: (entry) => entry.description || "—" },
      ]} />
      {open && <Dialog open title="Add prepaid ledger entry" onClose={() => setOpen(false)} footer={
        <>
          <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
          <Button form="prepaid-ledger-form" type="submit" disabled={invalid}>Save entry</Button>
        </>
      }>
        <form id="prepaid-ledger-form" className="tuition-fields" onSubmit={save}>
          <Select label="Entry type" value={reason} onChange={(event) => setReason(event.target.value as "credit" | "adjustment")}
            options={[{ value: "credit", label: reasons.credit }, { value: "adjustment", label: reasons.adjustment }]} />
          <TextField label="Sessions" type="number" step="1" value={amount} required onChange={(event) => setAmount(event.target.value)}
            error={balance + delta < 0 ? "The balance cannot go below zero." : undefined} />
          <TextField label="Description" className="tuition-field-wide" multiline value={description} required={reason === "adjustment"}
            onChange={(event) => setDescription(event.target.value)} />
        </form>
      </Dialog>}
    </Card>
  );
}
