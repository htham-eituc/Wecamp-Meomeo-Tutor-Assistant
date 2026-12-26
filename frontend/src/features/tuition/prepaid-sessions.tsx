import { useState, type FormEvent } from "react";
import { EmptyState } from "../../components/common/empty-state";
import { Badge, Banner, Button, Card, Dialog, Select, StatCard, Table, TextField } from "../../components/ui";
import { formatDMY, parseISO } from "../../lib/date";
import { billingError, classEnrollments, prepaidHistory, useBillingQuery, vietnamDay, type BillingClass, type LedgerReason } from "./tuition-api";

const reasons = {
  OPENING_BALANCE: "Opening balance",
  MANUAL_CREDIT: "Manual credit",
  MANUAL_ADJUSTMENT: "Manual adjustment",
  LESSON_CONSUMPTION: "Lesson consumption",
  REVERSAL: "Reversal",
};

export function PrepaidSessions({ classes }: { classes: BillingClass[] }) {
  const eligible = classes.filter((cls) => ["FIXED_PRIVATE", "FLEXIBLE_PRIVATE"].includes(cls.classType)
    && ["PER_SCHEDULED_SESSION", "PER_SESSION", "PER_BOOKED_SESSION", "HOURLY"].includes(cls.tuitionPolicy));
  const [selectedClass, setClass] = useState("");
  const classId = selectedClass || eligible[0]?.id;
  const [selectedEnrollment, setEnrollment] = useState("");
  const [retry, setRetry] = useState(0);
  const enrollments = useBillingQuery(classId ?? null, classEnrollments, retry);
  const items = enrollments?.data?.items ?? [];
  const id = selectedEnrollment || items[0]?.id;
  return (
    <Card as="section" className="tuition-stack" role="tabpanel" id="tutor-tuition-panel-prepaid" aria-labelledby="tutor-tuition-tab-prepaid">
      <h2>Prepaid sessions</h2>
      {!eligible.length ? <EmptyState title="No classes support prepaid sessions" /> : <>
        <div className="tuition-fields">
          <Select label="Class" value={classId} options={eligible.map((cls) => ({ value: cls.id, label: cls.name }))}
            onChange={(event) => { setClass(event.target.value); setEnrollment(""); }} />
          <Select label="Enrollment" disabled={!items.length} value={id ?? ""} options={items.length ? items.map((entry) => ({
            value: entry.id, label: entry.student.fullName + " (" + formatDMY(parseISO(entry.startsOn)) + ")",
          })) : [{ value: "", label: "No enrollments" }]} onChange={(event) => setEnrollment(event.target.value)} />
        </div>
        {enrollments?.error ? <Banner tone="danger" title={enrollments.error}><Button onClick={() => setRetry(retry + 1)}>Retry</Button></Banner>
          : !enrollments?.data ? <p role="status">Loading enrollments...</p>
          : !id ? <EmptyState title="No enrollments for this class" /> : <Ledger key={id} id={id} />}
      </>}
    </Card>
  );
}

function Ledger({ id }: { id: string }) {
  const [refresh, setRefresh] = useState(0);
  const result = useBillingQuery(id, prepaidHistory, refresh);
  const ledger = result?.data;
  const [reason, setReason] = useState<LedgerReason>();
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const delta = Number(amount);
  const invalid = !ledger || !Number.isInteger(delta) || Math.abs(delta) > 2147483647 || delta === 0
    || (reason !== "MANUAL_ADJUSTMENT" && delta < 0) || ledger.remaining + delta < 0
    || (reason === "MANUAL_ADJUSTMENT" && !description.trim());
  const hasOpening = ledger?.entries.some((entry) => entry.reason === "OPENING_BALANCE");

  function startEntry(next: LedgerReason) {
    setReason(next);
    setAmount("");
    setDescription("");
    setError("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || invalid || !reason) return;
    setBusy(true);
    setError("");
    try {
      await prepaidHistory(id, { reason, deltaSessions: delta, description: description.trim() });
      setRefresh((value) => value + 1);
      setReason(undefined);
    } catch (error) { setError(billingError(error)); }
    finally { setBusy(false); }
  }

  if (result?.error) return <Banner tone="danger" title={result.error}><Button onClick={() => setRefresh(refresh + 1)}>Retry</Button></Banner>;
  if (!ledger) return <p role="status">Loading prepaid sessions...</p>;
  return <>
    <div className="tuition-prepaid-actions">
      {!hasOpening && <Button variant="secondary" onClick={() => startEntry("OPENING_BALANCE")}>Record opening balance</Button>}
      <Button variant="secondary" onClick={() => startEntry("MANUAL_ADJUSTMENT")}>Adjust balance</Button>
      <Button icon="plus" onClick={() => startEntry("MANUAL_CREDIT")}>Add credits</Button>
    </div>
    <div className="tuition-stats">
      <StatCard label="Credited" value={String(ledger.credited)} />
      <StatCard label="Used" value={String(ledger.used)} />
      <StatCard label="Remaining sessions" value={String(ledger.remaining)} tone="accent" />
    </div>
    {ledger.remaining === 0 && <div><Badge tone="warning">No prepaid sessions left</Badge></div>}
    <Table rowKey="id" caption="Prepaid session history" rows={ledger.entries} empty={<EmptyState title="No ledger entries" />} columns={[
      { key: "createdAt", header: "Date", render: (entry) => formatDMY(parseISO(vietnamDay(entry.createdAt))) },
      { key: "reason", header: "Entry", render: (entry) => reasons[entry.reason] },
      { key: "deltaSessions", header: "Sessions", align: "right", render: (entry) => entry.deltaSessions > 0 ? "+" + entry.deltaSessions : entry.deltaSessions },
      { key: "description", header: "Description", render: (entry) => entry.description || "\u2014" },
    ]} />
    {reason && <Dialog open title="Add prepaid ledger entry" onClose={() => { if (!busy) setReason(undefined); }} footer={<>
      <Button variant="secondary" disabled={busy} onClick={() => setReason(undefined)}>Cancel</Button>
      <Button form="prepaid-ledger-form" type="submit" disabled={busy || invalid}>Save entry</Button>
    </>}>
      {error && <Banner tone="danger" title={error} />}
      <form id="prepaid-ledger-form" onSubmit={save}>
        <fieldset disabled={busy} className="tuition-fields tuition-input-group">
          <Select label="Entry type" value={reason} onChange={(event) => setReason(event.target.value as LedgerReason)}
            options={(["OPENING_BALANCE", "MANUAL_CREDIT", "MANUAL_ADJUSTMENT"] as const)
              .filter((entry) => entry !== "OPENING_BALANCE" || !hasOpening).map((entry) => ({ value: entry, label: reasons[entry] }))} />
          <TextField label="Sessions" type="number" step="1" value={amount} required onChange={(event) => setAmount(event.target.value)}
            error={ledger.remaining + delta < 0 ? "The balance cannot go below zero." : undefined} />
          <TextField label="Description" className="tuition-field-wide" multiline value={description} required={reason === "MANUAL_ADJUSTMENT"}
            maxLength={500} onChange={(event) => setDescription(event.target.value)} />
        </fieldset>
      </form>
    </Dialog>}
  </>;
}
