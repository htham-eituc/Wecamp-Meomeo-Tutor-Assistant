import { useServerAction } from "../../hooks/use-server-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { EmptyState } from "../../components/common/empty-state";
import { Banner, Button, Card, Dialog, Pagination, Table, TextField } from "../../components/ui";
import { formatDMY, parseISO } from "../../lib/date";
import { billingError, prepaidHistory, useBillingQuery, vietnamDay, type Ledger, type LedgerReason } from "./tuition-api";

const reasons = {
  OPENING_BALANCE: "Opening balance",
  MANUAL_CREDIT: "Manual credit",
  PACKAGE_PURCHASE: "Package purchase",
  MANUAL_ADJUSTMENT: "Manual adjustment",
  LESSON_CONSUMPTION: "Lesson consumption",
  REVERSAL: "Reversal",
};

const actions: Record<LedgerReason, string> = {
  OPENING_BALANCE: "Record opening balance",
  MANUAL_CREDIT: "Add credits",
  MANUAL_ADJUSTMENT: "Adjust balance",
};

const signed = (amount: number) => amount > 0 ? `+${amount}` : String(amount);
const historyPageSize = 10;

type Props = {
  enrollmentId: string;
  student: string;
  className: string;
  onClose: () => void;
  onBalance: (id: string, balance: Ledger) => void;
};

export function PrepaidDetails({ enrollmentId, student, className, onClose, onBalance }: Props) {
  const result = useBillingQuery("prepaid", enrollmentId, prepaidHistory);
  const ledger = result.data;
  const mutate = useServerAction([["billing", "prepaid-overview"]]);
  const [historyPage, setHistoryPage] = useState(1);
  const [reason, setReason] = useState<LedgerReason>();
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const actionButtons = useRef<HTMLDivElement>(null);
  const restoreActionFocus = useRef(false);
  const adjusting = reason === "MANUAL_ADJUSTMENT";
  const delta = Number(amount);
  const negativeBalance = !!ledger && ledger.remaining + delta < 0;
  const invalid = !ledger || !Number.isInteger(delta) || Math.abs(delta) > 2147483647
    || delta === 0 || (!adjusting && delta < 0) || negativeBalance || (adjusting && !description.trim());

  useEffect(() => {
    if (reason) form.current?.querySelector("input")?.focus();
    else if (restoreActionFocus.current) {
      restoreActionFocus.current = false;
      actionButtons.current?.querySelector("button")?.focus();
    }
  }, [reason]);

  function startEntry(next: LedgerReason) {
    setAmount("");
    setDescription("");
    setError("");
    setNotice("");
    setReason(next);
  }

  function endEntry() {
    restoreActionFocus.current = true;
    setReason(undefined);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || invalid || !reason) return;
    setBusy(true);
    setError("");
    try {
      const saved = await mutate(() => prepaidHistory(enrollmentId, { reason: reason!, deltaSessions: delta, description: description.trim() }));
      result.setData(saved);
      onBalance(enrollmentId, saved);
      setHistoryPage(1);
      setNotice(reason === "MANUAL_ADJUSTMENT" ? "Balance adjusted."
        : reason === "OPENING_BALANCE" ? "Opening balance recorded." : "Credits added.");
      endEntry();
    } catch (error) { setError(billingError(error)); }
    finally { setBusy(false); }
  }

  // The API orders the complete ledger newest first. Subtract each change to walk back from the current balance.
  let balance = ledger?.remaining ?? 0;
  const history = ledger?.entries.map((entry) => {
    const row = { ...entry, balanceAfter: balance };
    balance -= entry.deltaSessions;
    return row;
  }) ?? [];
  const historyPageCount = Math.max(1, Math.ceil(history.length / historyPageSize));
  const offset = (historyPage - 1) * historyPageSize;
  const adjustments = ledger ? ledger.remaining + ledger.used - ledger.credited : 0;

  return (
    <Dialog open variant="drawer" className="tuition-prepaid-drawer" title="Prepaid details" onClose={() => { if (!busy) onClose(); }}>
      <div className="tuition-prepaid-identity">
        <h3>{student}</h3>
        <p className="tuition-muted">{className}</p>
      </div>
      {result?.error && !ledger && <Banner tone="danger" title={result.error}>
        <Button variant="secondary" size="sm" onClick={() => void result.refetch()}>Retry</Button>
      </Banner>}
      {!ledger && !result?.error && <p role="status">Loading credit history...</p>}
      {ledger && <>
        <Card tone="accent" padding="sm" className="tuition-prepaid-balance">
          <div className="pw-stat">
            <span className="pw-stat__label">Remaining sessions</span>
            <strong className="pw-stat__value">{ledger.remaining}</strong>
          </div>
          <progress aria-label="Remaining credits" value={ledger.remaining} max={Math.max(1, ledger.remaining + ledger.used)}
            aria-valuetext={`${ledger.remaining} sessions remaining, ${ledger.used} used`} />
          <div className="tuition-prepaid-counts"><span>{ledger.credited} credited</span><span>{ledger.used} used</span></div>
          {adjustments !== 0 && <span className="tuition-muted">Net adjustments {signed(adjustments)}</span>}
        </Card>
        {notice && <div role="status"><Banner tone="success" title={notice} /></div>}
        {reason ? (
          <Card className="tuition-stack" padding="sm">
            <h3>{actions[reason]}</h3>
            {error && <Banner tone="danger" title={error} />}
            <form ref={form} onSubmit={save}>
              <fieldset disabled={busy} className="tuition-stack tuition-input-group">
                <TextField label="Sessions" type="number" step="1" min={adjusting ? -ledger.remaining : 1} max={2147483647}
                  value={amount} required onChange={(event) => setAmount(event.target.value)}
                  hint={adjusting ? "Use a positive number to add sessions or a negative number to subtract them." : undefined}
                  error={adjusting && negativeBalance ? "The balance cannot go below zero." : undefined} />
                <TextField label={adjusting ? "Reason for adjustment" : "Description (optional)"} multiline value={description}
                  required={adjusting} maxLength={500} onChange={(event) => setDescription(event.target.value)} />
                <div className="tuition-prepaid-actions">
                  <Button variant="secondary" disabled={busy} onClick={endEntry}>Cancel</Button>
                  <Button type="submit" disabled={busy || invalid}>{busy ? "Saving..." : "Save entry"}</Button>
                </div>
              </fieldset>
            </form>
          </Card>
        ) : (
          <div className="tuition-prepaid-actions" ref={actionButtons}>
            <Button variant="secondary" icon="plus" onClick={() => startEntry("MANUAL_CREDIT")}>{actions.MANUAL_CREDIT}</Button>
            <Button variant="secondary" onClick={() => startEntry("MANUAL_ADJUSTMENT")}>{actions.MANUAL_ADJUSTMENT}</Button>
            {!ledger.entries.some((entry) => entry.reason === "OPENING_BALANCE") && (
              <Button variant="ghost" onClick={() => startEntry("OPENING_BALANCE")}>{actions.OPENING_BALANCE}</Button>
            )}
          </div>
        )}
        <section className="tuition-stack tuition-prepaid-history">
          <h3>Credit history</h3>
          <Table rowKey="id" caption="Prepaid session history" rows={history.slice(offset, offset + historyPageSize)}
            empty={<EmptyState title="No credit transactions yet" />} columns={[
              { key: "transaction", header: "Transaction", render: (entry) => <>
                <strong>{reasons[entry.reason]}</strong>
                <small className="tuition-cell-note">{formatDMY(parseISO(vietnamDay(entry.createdAt)))}</small>
                {entry.description && <small className="tuition-cell-note">{entry.description}</small>}
              </> },
              { key: "deltaSessions", header: "Change", align: "right", render: (entry) => signed(entry.deltaSessions) },
              { key: "balanceAfter", header: "Balance", align: "right" },
            ]} />
          {historyPageCount > 1 && <Pagination page={historyPage} pageCount={historyPageCount} onChange={setHistoryPage} aria-label="Credit history pages" />}
        </section>
      </>}
    </Dialog>
  );
}
