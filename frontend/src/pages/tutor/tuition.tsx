import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import { Badge, Banner, Button, Card, DatePicker, Dialog, Pagination, Select, StatCard, StatusBadge, Table, Tabs, TextField } from "../../components/ui";
import { formatDMY, parseISO, toISO } from "../../lib/date";
import { formatVND } from "../../lib/format";
import { TUITION_POLICY_LABELS } from "../../services/class-service";
import { PrepaidPreview } from "../../features/tuition/prepaid-preview";
import {
  billStatus, billTotal, initialBills, isEnrollmentFee, monthPeriod, PAYMENT_LABELS,
  previewBills, previewClasses, previewMonth, type Bill, type BillPreview, type PaymentMethod, type ReviewLine,
} from "../../features/tuition/tuition-preview";
import "./tuition.css";

const tabs = [{ id: "bills", label: "Bills" }, { id: "payments", label: "Payment history" }, { id: "prepaid", label: "Prepaid sessions" }];
const classOptions = previewClasses.map(({ id, name }) => ({ value: id, label: name }));
const studentOptions = (names: string[]) => names.map((name) => ({ value: name, label: name }));
const classNameFor = (id: string) => previewClasses.find((entry) => entry.id === id)?.name ?? "";
const dateLabel = (day: string) => formatDMY(parseISO(day));
const periodLabel = (bill: Bill) => `${dateLabel(bill.startsOn)} – ${dateLabel(bill.endsOn)}`;

function ReviewTable({ bill, sessions }: { bill: BillPreview; sessions: boolean }) {
  return <Table className={sessions ? "tuition-session-table" : undefined}
    rowKey="id" caption={`Tuition preview for ${bill.student}`} rows={bill.lines} columns={[
    { key: "date", header: "Date", render: (line) => <span className="tuition-lesson-date">{dateLabel(line.date)}{line.time && <small className="tuition-cell-note">{line.time}</small>}</span> },
    { key: "description", header: sessions ? "Lesson" : "Fee", strong: true },
    ...(sessions ? [
      { key: "attendance", header: "Attendance" },
      { key: "duration", header: "Duration", render: (line: ReviewLine) => `${line.duration} min` },
    ] : []),
    { key: "unitAmount", header: "Unit price", align: "right", render: (line) => formatVND(line.unitAmount) },
    { key: "amount", header: "Charge", align: "right", render: (line) => formatVND(line.amount) },
    { key: "reason", header: "Billing decision", width: sessions ? "25%" : undefined, render: (line) => (
      <><span className="tuition-decision">{line.eligible ? "Charged" : "Excluded"}</span><small className="tuition-cell-note">{line.reason}</small></>
    ) },
  ]} />;
}

// Use the same fee table pattern as the student portal with tutor-only actions outside it.
function BillBreakdown({ bill }: { bill: Bill }) {
  const status = billStatus(bill);
  return (
    <section className="pw-fee">
      <header className="pw-fee__head">
        <div>
          <h3 className="pw-fee__title">{bill.student}</h3>
          <p className="pw-fee__month">{classNameFor(bill.classId)} · {periodLabel(bill)}</p>
          <p className="pw-fee__month">Issued {dateLabel(bill.issuedOn)}</p>
        </div>
        {status === "void" ? <Badge tone="neutral">Void</Badge> : <StatusBadge status={status} />}
      </header>
      <div className="pw-fee__scroll">
        <table className="pw-table">
          <caption className="pw-visually-hidden">Fee breakdown for {bill.student}</caption>
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col">Date</th>
              <th scope="col" className="pw-table__num">Qty</th>
              <th scope="col" className="pw-table__num">Unit price</th>
              <th scope="col" className="pw-table__num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {bill.items.map((item) => (
              <tr key={item.id}>
                <td>{item.description}</td>
                <td>{dateLabel(item.date)}</td>
                <td className="pw-table__num">{item.quantity}</td>
                <td className="pw-table__num">{formatVND(item.unitAmount)}</td>
                <td className="pw-table__num">{formatVND(item.amount)}</td>
              </tr>
            ))}
            {bill.adjustment && (
              <tr><td colSpan={4}>{bill.adjustment.description}</td><td className="pw-table__num">{formatVND(bill.adjustment.amount)}</td></tr>
            )}
          </tbody>
          <tfoot>
            <tr><th scope="row" colSpan={4}>Total</th><td className="pw-table__num">{formatVND(billTotal(bill))}</td></tr>
            {status !== "void" && (
              <tr className="pw-table__due"><th scope="row" colSpan={4}>Balance due</th><td className="pw-table__num">{formatVND(bill.payment ? 0 : billTotal(bill))}</td></tr>
            )}
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function GenerateDialog({ bills, onClose, onIssue }: { bills: Bill[]; onClose: () => void; onIssue: (bills: Bill[]) => void }) {
  const [classId, setClassId] = useState(previewClasses[0].id);
  const [student, setStudent] = useState("");
  const [month, setMonth] = useState(previewMonth);
  const [startsOn, setStartsOn] = useState(monthPeriod(previewMonth)[0]);
  const [endsOn, setEndsOn] = useState(monthPeriod(previewMonth)[1]);
  const [drafts, setDrafts] = useState<BillPreview[] | null>(null);
  const [adjustments, setAdjustments] = useState<Record<string, { amount: string; description: string }>>({});
  const cls = previewClasses.find((entry) => entry.id === classId)!;
  const monthly = cls.tuitionPolicy === "FIXED_MONTHLY";
  const enrollmentFee = isEnrollmentFee(cls.tuitionPolicy);
  const reviewed = (drafts ?? []).map((bill) => {
    const adjustment = adjustments[bill.id];
    if (!adjustment?.amount || Number(adjustment.amount) === 0) return bill;
    return { ...bill, adjustment: { amount: Number(adjustment.amount), description: adjustment.description.trim() } };
  });
  const invalid = reviewed.some((bill) => bill.adjustment && (
    !bill.adjustment.description || !Number.isSafeInteger(bill.adjustment.amount) || !Number.isSafeInteger(billTotal(bill)) || billTotal(bill) < 0
  ));
  const eligible = reviewed.filter((bill) => bill.items.length > 0 && billTotal(bill) > 0);
  const sessions = !monthly && !enrollmentFee;
  const subtotal = reviewed.reduce((sum, bill) => sum + bill.items.reduce((amount, line) => amount + line.amount, 0), 0);
  const units = reviewed.reduce((sum, bill) => sum + bill.items.reduce((quantity, line) => quantity + line.quantity, 0), 0);
  const adjustmentTotal = reviewed.reduce((sum, bill) => sum + (bill.adjustment?.amount ?? 0), 0);

  function handlePreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const period = monthly ? monthPeriod(month) : enrollmentFee ? monthPeriod(previewMonth) : [startsOn, endsOn];
    setAdjustments({});
    setDrafts(previewBills(classId, student, period[0], period[1], bills));
  }

  return (
    <Dialog open size="lg" className="tuition-generate-dialog" title="Generate bills" onClose={onClose}>
      <form id="tuition-preview-form" className="tuition-preview-form" onSubmit={handlePreview} onChange={() => setDrafts(null)}>
        <div className="tuition-fields">
          <Select label="Class" hint={TUITION_POLICY_LABELS[cls.tuitionPolicy]} options={classOptions} value={classId} onChange={(event) => {
            setClassId(event.target.value);
            setStudent("");
          }} />
          <Select label="Student" options={[{ value: "", label: "All enrolled students" }, ...studentOptions(cls.students)]} value={student} onChange={(event) => setStudent(event.target.value)} />
          {monthly && <DatePicker label="Billing month" precision="month-grid" value={`${month}-01`} onChange={(day) => { setMonth(day.slice(0, 7)); setDrafts(null); }} />}
          {!monthly && !enrollmentFee && (
            <>
              <DatePicker label="Start date" value={startsOn} max={endsOn} onChange={(day) => { setStartsOn(day); setDrafts(null); }} />
              <DatePicker label="End date" value={endsOn} min={startsOn} onChange={(day) => { setEndsOn(day); setDrafts(null); }} />
            </>
          )}
        </div>
        <div className="tuition-preview-action"><Button type="submit">Preview charges</Button></div>
      </form>
      {drafts && <div className="tuition-review">
        <div className="tuition-stack">
          {reviewed.some((bill) => bill.lines.some((line) => line.attendance === "Pending")) && (
            <Banner tone="warning" title="Attendance needs review">
              One demo lesson has unmarked attendance. <Link to="/tutor/attendance">Open Attendance</Link>
            </Banner>
          )}
          {reviewed.length === 0 && <EmptyState title="No eligible charges" body="Try another student, class or period." />}
          {reviewed.map((bill) => {
            const value = adjustments[bill.id] ?? { amount: "", description: "" };
            const change = (field: "amount" | "description", input: string) =>
              setAdjustments((current) => ({ ...current, [bill.id]: { ...value, [field]: input } }));
            return (
              <section key={bill.id} className="tuition-stack tuition-student-review" aria-label={`Charges for ${bill.student}`}>
                <div className="tuition-section-heading"><h2>{bill.student}</h2><span className="tuition-muted">{periodLabel(bill)}</span></div>
                <ReviewTable bill={bill} sessions={sessions} />
                {bill.items.length > 0 && <div className="tuition-fields">
                  <TextField label={`Adjustment for ${bill.student} (VND)`} type="number" step="1" value={value.amount}
                    error={bill.adjustment && !Number.isSafeInteger(bill.adjustment.amount) ? "Enter a whole VND amount." : undefined}
                    onChange={(event) => change("amount", event.target.value)} />
                  <TextField label="Adjustment description" value={value.description} error={bill.adjustment && !bill.adjustment.description ? "Enter a reason for this adjustment." : undefined} onChange={(event) => change("description", event.target.value)} />
                </div>}
                {billTotal(bill) < 0 && <Banner tone="danger" title="The total cannot be negative." />}
                {billTotal(bill) === 0 && <p className="tuition-muted">No bill will be issued for this student.</p>}
                <strong>Student total · {formatVND(billTotal(bill))}</strong>
              </section>
            );
          })}
        </div>
        <Card as="aside" className="tuition-stack tuition-summary">
          <h2>Bill summary</h2>
          <dl>
            <div><dt>Tuition subtotal</dt><dd>{formatVND(subtotal)}</dd></div>
            <div><dt>{cls.tuitionPolicy === "HOURLY" ? "Billable hours" : sessions ? "Chargeable sessions" : "Fee items"}</dt><dd>{units}</dd></div>
            <div><dt>Adjustments</dt><dd>{formatVND(adjustmentTotal)}</dd></div>
            <div className="tuition-summary-total"><dt>Amount due</dt><dd>{formatVND(subtotal + adjustmentTotal)}</dd></div>
          </dl>
          <Button disabled={invalid || eligible.length === 0} onClick={() => onIssue(eligible)}>Issue {eligible.length === 1 ? "bill" : "bills"}</Button>
        </Card>
      </div>}
    </Dialog>
  );
}

function BillDialog({ bill, onClose, onSave }: { bill: Bill; onClose: () => void; onSave: (bill: Bill) => void }) {
  const [action, setAction] = useState<"detail" | "payment" | "void">("detail");
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [paidOn, setPaidOn] = useState(toISO(new Date()));
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (billStatus(bill) !== "unpaid") return;
    if (action === "payment" && paidOn && paidOn <= toISO(new Date())) {
      onSave({ ...bill, payment: { method, paidOn, amount: billTotal(bill), note: note.trim() } });
    } else if (action === "void" && reason.trim()) {
      onSave({ ...bill, voidReason: reason.trim() });
    }
  }

  return (
    <Dialog key={action} open size={action === "detail" ? "lg" : "sm"} variant={action === "detail" ? "drawer" : "dialog"}
      className={action === "detail" ? "tuition-detail-drawer" : undefined}
      title={{ detail: bill.reference, payment: "Record payment", void: "Void bill" }[action]}
      onClose={action === "detail" ? onClose : () => setAction("detail")}
      footer={action === "detail" ? billStatus(bill) === "unpaid" && (
        <>
          <Button variant="danger" onClick={() => setAction("void")}>Void bill</Button>
          <Button onClick={() => setAction("payment")}>Record payment</Button>
        </>
      ) : (
        <>
          <Button variant="secondary" onClick={() => setAction("detail")}>Back</Button>
          <Button type="submit" form="tuition-bill-action" variant={action === "void" ? "danger" : undefined}
            disabled={action === "void" && !reason.trim()}>{action === "void" ? "Confirm void" : "Save payment"}</Button>
        </>
      )}>
      <div className="tuition-stack">
        {action === "detail" ? <BillBreakdown bill={bill} /> : <p className="tuition-muted">{bill.reference} · {bill.student} · {formatVND(billTotal(bill))} due</p>}
        {bill.voidReason && <Banner tone="info" title="Bill voided">{bill.voidReason}</Banner>}
        {bill.payment && (
          <Banner tone="success" title={`Paid ${formatVND(bill.payment.amount)}`}>
            {dateLabel(bill.payment.paidOn)} · {PAYMENT_LABELS[bill.payment.method]}
            {bill.payment.note && <p>{bill.payment.note}</p>}
          </Banner>
        )}
        {action !== "detail" && (
          <form id="tuition-bill-action" className="tuition-fields" onSubmit={save}>
            {action === "void" ? (
              <TextField label="Reason for voiding" className="tuition-field-wide" multiline required value={reason} onChange={(event) => setReason(event.target.value)} />
            ) : (
              <>
                <Select label="Payment method" value={method} options={Object.entries(PAYMENT_LABELS).map(([value, label]) => ({ value, label }))} onChange={(event) => setMethod(event.target.value as PaymentMethod)} />
                <DatePicker label="Date received" max={toISO(new Date())} value={paidOn} onChange={setPaidOn} />
                <TextField label="Full payment amount" readOnly value={formatVND(billTotal(bill))} />
                <TextField label="Note (optional)" value={note} onChange={(event) => setNote(event.target.value)} />
              </>
            )}
          </form>
        )}
      </div>
    </Dialog>
  );
}

export function TuitionPage() {
  const [bills, setBills] = useState(initialBills);
  const [tab, setTab] = useState("bills");
  const [classId, setClassId] = useState("");
  const [student, setStudent] = useState("");
  const [month, setMonth] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: string; direction: "asc" | "desc" }>({ key: "issued", direction: "desc" });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [generating, setGenerating] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [notice, setNotice] = useState("");
  const current = bills.find((bill) => bill.id === selected);
  const active = bills.filter((bill) => !bill.voidReason);
  const isHistory = tab === "payments";
  const students = [...new Set(bills.map((bill) => bill.student))].sort();
  const query = search.trim().toLocaleLowerCase("en");
  const visible = bills.filter((bill) => {
    if ((classId && bill.classId !== classId) || (student && bill.student !== student)) return false;
    if (query && !`${bill.reference} ${bill.student}`.toLocaleLowerCase("en").includes(query)) return false;
    if (isHistory) return bill.payment && (!month || bill.payment.paidOn.startsWith(month));
    if (status && billStatus(bill) !== status) return false;
    if (!month) return true;
    const [first, last] = monthPeriod(month);
    return bill.startsOn <= last && bill.endsOn >= first;
  }).sort((left, right) => {
    const compare = sort.key === "total" ? billTotal(left) - billTotal(right) :
      sort.key === "student" ? left.student.localeCompare(right.student, "vi") :
      sort.key === "reference" ? left.reference.localeCompare(right.reference) :
      (isHistory ? left.payment?.paidOn ?? "" : left.issuedOn).localeCompare(isHistory ? right.payment?.paidOn ?? "" : right.issuedOn);
    return sort.direction === "asc" ? compare : -compare;
  });
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const first = (currentPage - 1) * pageSize;

  function issue(drafts: Bill[]) {
    setBills((currentBills) => [
      ...drafts.map((bill, index) => ({
        ...bill, id: crypto.randomUUID(), issuedOn: toISO(new Date()),
        reference: `BILL-${String(currentBills.length + index + 1).padStart(4, "0")}`,
      })),
      ...currentBills,
    ]);
    setGenerating(false);
    setTab("bills");
    setClassId("");
    setStudent("");
    setMonth("");
    setStatus("");
    setSearch("");
    setPage(1);
    setNotice(`${drafts.length} demo ${drafts.length === 1 ? "bill" : "bills"} issued.`);
  }

  function save(updated: Bill) {
    setBills((currentBills) => currentBills.map((bill) =>
      bill.id === updated.id && billStatus(bill) === "unpaid" ? updated : bill,
    ));
    setSelected(undefined);
    setNotice(updated.payment ? "Demo payment recorded." : "Demo bill voided.");
  }

  return (
    <div className="tuition-stack">
      <PageHeader title="Tuition & Payments" description="Review tuition, issue bills, and record offline payments."
        actions={<Button icon="plus" onClick={() => setGenerating(true)}>Generate bills</Button>} />
      <Banner tone="info" title="Demo data">Changes on this page reset when you reload.</Banner>
      {notice && <Banner tone="success" title={notice} onDismiss={() => setNotice("")} />}
      <div className="tuition-stats">
        <StatCard label="Total billed" value={formatVND(active.reduce((sum, bill) => sum + billTotal(bill), 0))} />
        <StatCard label="Payments recorded" value={formatVND(active.reduce((sum, bill) => sum + (bill.payment?.amount ?? 0), 0))} />
        <StatCard label="Outstanding" value={formatVND(active.reduce((sum, bill) => sum + (bill.payment ? 0 : billTotal(bill)), 0))} tone="accent" />
      </div>
      <Tabs tabs={tabs} activeId={tab} onChange={(id) => { setTab(id); setPage(1); }} idPrefix="tutor-tuition" aria-label="Tuition records" />
      <div hidden={tab !== "prepaid"}><PrepaidPreview /></div>
      {tab !== "prepaid" && <Card as="section" className="tuition-stack" role="tabpanel" id={`tutor-tuition-panel-${tab}`} aria-labelledby={`tutor-tuition-tab-${tab}`}>
        <div className="tuition-fields tuition-filters" onChange={() => setPage(1)}>
          <TextField label="Search" type="search" icon="search" placeholder="Student or bill reference" value={search} onChange={(event) => setSearch(event.target.value)} />
          <Select label="Class" options={[{ value: "", label: "All classes" }, ...classOptions]} value={classId} onChange={(event) => setClassId(event.target.value)} />
          <Select label="Student" options={[{ value: "", label: "All students" }, ...studentOptions(students)]} value={student} onChange={(event) => setStudent(event.target.value)} />
          <div className="tuition-period-filter">
            <DatePicker label={isHistory ? "Payment month" : "Billing month"} precision="month-grid"
              placeholder="All months" value={month ? `${month}-01` : ""}
              onChange={(day) => { setMonth(day.slice(0, 7)); setPage(1); }} />
            {month && <Button size="sm" variant="ghost" icon="x" iconOnly aria-label="Clear month filter" onClick={() => { setMonth(""); setPage(1); }} />}
          </div>
          {!isHistory && <Select label="Status" value={status} options={[
            { value: "", label: "All statuses" }, { value: "unpaid", label: "Unpaid" }, { value: "paid", label: "Paid" }, { value: "void", label: "Void" },
          ]} onChange={(event) => setStatus(event.target.value)} />}
        </div>
        <p className="page-header__desc" role="status">{visible.length ? `${first + 1}–${Math.min(first + pageSize, visible.length)} of ${visible.length}` : "0 results"}</p>
        <Table rowKey="id" rows={visible.slice(first, first + pageSize)} caption={isHistory ? "Payment history" : "Tuition bills"}
          sortKey={sort.key} sortDir={sort.direction} onSort={(key) => {
            setSort({ key, direction: sort.key === key && sort.direction === "asc" ? "desc" : "asc" });
            setPage(1);
          }}
          onRowClick={(bill) => setSelected(bill.id)} selectedKey={selected}
          empty={<EmptyState title={isHistory ? "No matching payments" : "No matching bills"} body="Try changing the filters." />}
          columns={[
            { key: "reference", header: "Bill reference", sortable: true },
            { key: "student", header: "Student", strong: true, sortable: true },
            { key: "class", header: "Class", render: (bill) => classNameFor(bill.classId) },
            ...(!isHistory ? [{ key: "period", header: "Billing period", render: periodLabel }] : []),
            { key: "issued", header: isHistory ? "Date received" : "Issued", sortable: true, render: (bill) => dateLabel(isHistory && bill.payment ? bill.payment.paidOn : bill.issuedOn) },
            { key: "state", header: isHistory ? "Method" : "Status", render: (bill) => {
              if (isHistory && bill.payment) return PAYMENT_LABELS[bill.payment.method];
              const state = billStatus(bill);
              return state === "void" ? <Badge tone="neutral">Void</Badge> : <StatusBadge status={state} />;
            } },
            { key: "total", header: "Amount", align: "right", sortable: true, render: (bill) => formatVND(isHistory ? bill.payment?.amount ?? 0 : billTotal(bill)) },
            ...(isHistory ? [{ key: "note", header: "Note", render: (bill: Bill) => bill.payment?.note || "—" }] : []),
          ]}
          rowActions={(bill) => <Button size="sm" variant="ghost" onClick={() => setSelected(bill.id)} aria-label={`View ${bill.reference} for ${bill.student}`}>View bill</Button>} />
          <div className="tuition-pagination">
            <Select label="Rows per page" value={String(pageSize)} options={[10, 20, 50].map((size) => ({ value: String(size), label: String(size) }))}
              onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }} />
            <Pagination page={currentPage} pageCount={pageCount} onChange={setPage} aria-label="Tuition pages" />
          </div>
      </Card>}
      {generating && <GenerateDialog bills={bills} onClose={() => setGenerating(false)} onIssue={issue} />}
      {current && <BillDialog key={current.id} bill={current} onClose={() => setSelected(undefined)} onSave={save} />}
    </div>
  );
}
