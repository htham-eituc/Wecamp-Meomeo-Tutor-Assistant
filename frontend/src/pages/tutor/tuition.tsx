import { useServerAction } from "../../hooks/use-server-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import { Badge, Banner, Button, Card, DatePicker, Dialog, Pagination, Select, StatCard, StatusBadge, Table, Tabs, TextField } from "../../components/ui";
import { formatDMY, parseISO, toISO } from "../../lib/date";
import { ApiError } from "../../services/api";
import { TUITION_POLICY_LABELS } from "../../services/class-service";
import { PrepaidSessions } from "../../features/tuition/prepaid-sessions";
import { BillingPicker } from "../../features/tuition/billing-picker";
import {
  billingError, billingOptions, billDetail, classEnrollments, formatMoney, isEnrollmentFee, issueBills,
  listBills, listPaymentHistory, monthPeriod, packageEnrollments, PAYMENT_LABELS, periodEnrollments, previewBills, recordPayment, useBillingQuery, vietnamDay, voidBill,
  type Bill, type BillingClass, type BillPreview, type PaymentMethod, type PaymentReceipt, type ReviewLine, type Selection,
} from "../../features/tuition/tuition-api";
import "./tuition.css";

const tabs = [{ id: "bills", label: "Bills" }, { id: "payments", label: "Payment history" }, { id: "prepaid", label: "Prepaid sessions" }];
const classOptions = (classes: BillingClass[]) => classes.map(({ id, name }) => ({ value: id, label: name }));
const dateLabel = (day: string) => formatDMY(parseISO(day));
const monthLabel = (month: string) => new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(parseISO(month + "-01"));
const enrollmentDateLabel = (day: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(parseISO(day));
const periodLabel = (bill: { startsOn: string; endsOn: string }) => `${dateLabel(bill.startsOn)} – ${dateLabel(bill.endsOn)}`;

const timeFilters = [
  { value: "all", label: "All time" },
  { value: "this-month", label: "This month" },
  { value: "last-month", label: "Last month" },
  { value: "last-three-months", label: "Last 3 months" },
  { value: "this-year", label: "This year" },
  { value: "custom", label: "Custom range" },
];
type TimeFilter = "all" | "this-month" | "last-month" | "last-three-months" | "this-year" | "custom";
type DateRange = { startsOn: string; endsOn: string };

function presetPeriod(filter: Exclude<TimeFilter, "custom">) {
  if (filter === "all") return null;
  const today = parseISO(vietnamDay());
  const year = today.getFullYear();
  const month = today.getMonth();
  if (filter === "this-year") return { startsOn: `${year}-01-01`, endsOn: `${year}-12-31` };
  const firstMonth = month - (filter === "last-three-months" ? 2 : filter === "last-month" ? 1 : 0);
  const lastMonth = filter === "last-month" ? firstMonth : month;
  return { startsOn: toISO(new Date(year, firstMonth, 1)), endsOn: toISO(new Date(year, lastMonth + 1, 0)) };
}

function CustomPeriodDialog({ value, onClose, onApply }: {
  value: DateRange | null; onClose: () => void; onApply: (range: DateRange) => void;
}) {
  const [startsOn, setStartsOn] = useState(value?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(value?.endsOn ?? "");
  const today = vietnamDay();
  return (
    <Dialog open title="Custom range" size="sm" onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button disabled={!startsOn || !endsOn || endsOn < startsOn} onClick={() => onApply({ startsOn, endsOn })}>Apply</Button>
      </>}>
      <div className="tuition-fields tuition-custom-period">
        <DatePicker label="Start date" today={today} value={startsOn} max={endsOn || undefined} onChange={setStartsOn} />
        <DatePicker label="End date" today={today} value={endsOn} min={startsOn || undefined} onChange={setEndsOn} />
      </div>
    </Dialog>
  );
}

function RequestState({ error, loading, onRetry }: { error?: string; loading: string; onRetry: () => void }) {
  return error ? <Banner tone="danger" title={error}><Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button></Banner>
    : <p role="status">{loading}</p>;
}

function ReviewTable({ bill, sessions }: { bill: BillPreview; sessions: boolean }) {
  return <Table className={sessions ? "tuition-session-table" : undefined}
    rowKey="id" caption={`Tuition preview for ${bill.student}`} rows={bill.lines} columns={[
    { key: "date", header: "Date", render: (line) => <span className="tuition-lesson-date">{dateLabel(line.date)}{line.time && <small className="tuition-cell-note">{line.time}</small>}</span> },
    { key: "description", header: sessions ? "Lesson" : "Fee", strong: true },
    ...(sessions ? [
      { key: "attendance", header: "Attendance" },
      { key: "duration", header: "Duration", render: (line: ReviewLine) => `${line.duration} min` },
    ] : []),
    { key: "unitAmount", header: "Unit price", align: "right", render: (line) => formatMoney(line.unitAmount) },
    { key: "amount", header: "Charge", align: "right", render: (line) => line.exclusion === "ATTENDANCE_PENDING"
      ? "Pending" : formatMoney(line.amount) },
    { key: "reason", header: "Billing decision", width: sessions ? "25%" : undefined, render: (line) => (
      <><span className="tuition-decision">{line.eligible ? "Charged" : "Excluded"}</span><small className="tuition-cell-note">{line.reason}</small></>
    ) },
  ]} />;
}

// Use the same fee table pattern as the student portal with tutor-only actions outside it.
function BillBreakdown({ bill }: { bill: Bill }) {
  const status = bill.status;
  return (
    <section className="pw-fee">
      <header className="pw-fee__head">
        <div>
          <h3 className="pw-fee__title">{bill.student}</h3>
          <p className="pw-fee__month">{bill.className} · {periodLabel(bill)}</p>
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
                <td>{item.date ? dateLabel(item.date) : "—"}</td>
                <td className="pw-table__num">{item.quantity}</td>
                <td className="pw-table__num">{formatMoney(item.unitAmount)}</td>
                <td className="pw-table__num">{formatMoney(item.amount)}</td>
              </tr>
            ))}
            {bill.adjustments.map((entry) => (
              <tr key={entry.id}><td colSpan={4}>{entry.description}</td><td className="pw-table__num">{formatMoney(BigInt(entry.amountDelta))}</td></tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th scope="row" colSpan={4}>Total</th><td className="pw-table__num">{formatMoney(bill.total)}</td></tr>
            {status !== "void" && (
              <tr className="pw-table__due"><th scope="row" colSpan={4}>Balance due</th><td className="pw-table__num">{formatMoney(bill.balanceDue)}</td></tr>
            )}
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function GenerateDialog({ classes, onClose, onIssue, onViewBill }: {
  classes: BillingClass[]; onClose: () => void; onIssue: (count: number) => void; onViewBill: (id: string) => void;
}) {
  const mutate = useServerAction([["billing"], ["dashboard"]]);
  const preview = useServerAction([]);
  const [classId, setClassId] = useState(classes[0].id);
  const [student, setStudent] = useState<string | undefined>("");
  const [packageSessions, setPackageSessions] = useState("");
  const [packageAmount, setPackageAmount] = useState("");
  const [month, setMonth] = useState(() => vietnamDay().slice(0, 7));
  const [startsOn, setStartsOn] = useState(() => monthPeriod(month)[0]);
  const [endsOn, setEndsOn] = useState(() => monthPeriod(month)[1]);
  const [drafts, setDrafts] = useState<Awaited<ReturnType<typeof previewBills>> | null>(null);
  const [openRows, setOpenRows] = useState<string[]>([]);
  const [adjustments, setAdjustments] = useState<Record<string, { amount: string; description: string }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cls = classes.find((entry) => entry.id === classId)!;
  const prepaid = cls.tuitionPolicy === "PREPAID_PACKAGE";
  const monthly = cls.tuitionPolicy === "FIXED_MONTHLY";
  const enrollmentFee = isEnrollmentFee(cls.tuitionPolicy);
  const sessions = !monthly && !enrollmentFee;
  const period = monthly || sessions;
  const enrollmentKey = period ? `${classId}/enrollments?${new URLSearchParams(monthly ? { month } : { startsOn, endsOn })}` : classId;
  const enrollmentResult = useBillingQuery(prepaid ? "package-enrollments" : period ? "period-enrollments" : "class-enrollments", enrollmentKey, prepaid ? packageEnrollments : period ? periodEnrollments : classEnrollments);
  const enrollments = enrollmentResult?.data?.items ?? [];
  const inPeriod = enrollments.filter((entry) => !entry.outsidePeriod);
  const students = enrollmentFee
    ? enrollments.map((entry) => ({ value: entry.id, label: `${entry.student.fullName} · ${dateLabel(entry.startsOn)}`,
      phone: entry.student.phone, detail: entry.student.phone ?? undefined }))
    : [...new Map(inPeriod.map(({ student }) => [student.id, {
      value: student.id, label: student.fullName, phone: student.phone, detail: student.phone ?? undefined,
    }])).values()];
  const inPeriodIds = new Set(students.map(({ value }) => value));
  const outsideStudents = new Map<string, typeof enrollments[number]>();
  for (const entry of enrollments) {
    if (!entry.outsidePeriod || inPeriodIds.has(entry.student.id)) continue;
    const previous = outsideStudents.get(entry.student.id);
    if (!previous || (entry.outsidePeriod === "BEFORE_ENROLLMENT" &&
      (previous.outsidePeriod !== "BEFORE_ENROLLMENT" || entry.startsOn < previous.startsOn))) {
      outsideStudents.set(entry.student.id, entry);
    }
  }
  const outsideOptions = [...outsideStudents.values()].map((entry) => ({
    value: entry.student.id, label: entry.student.fullName, phone: entry.student.phone,
    detail: entry.outsidePeriod === "BEFORE_ENROLLMENT" ? `Enrollment starts on ${enrollmentDateLabel(entry.startsOn)}.`
      : entry.endsOn ? `Enrollment ended on ${enrollmentDateLabel(entry.endsOn)}.` : "Outside this billing period.",
  }));
  const allowAll = !prepaid && (!period || students.length > 0);
  const studentOptions = allowAll ? [
    { value: "", label: period ? `All students in this period (${students.length})` : "All enrolled students" }, ...students,
  ] : students;
  const canPreview = !busy && Boolean(enrollmentResult?.data)
    && (student === "" ? allowAll : student !== undefined && inPeriodIds.has(student));
  const invalidSelection = Boolean(enrollmentResult?.data) && (student === undefined || Boolean(student && !inPeriodIds.has(student)));
  const reviewed = (drafts?.rows ?? []).map((bill) => {
    const value = adjustments[bill.id];
    const invalidAmount = Boolean(value?.amount && !/^[+-]?\d+$/.test(value.amount));
    const amount = value?.amount && !invalidAmount ? BigInt(value.amount) : 0n;
    const description = value?.description.trim() ?? "";
    return { ...bill, amount, description, invalidAmount, total: bill.subtotal + amount };
  });
  const invalid = reviewed.some((bill) => bill.invalidAmount || (bill.amount !== 0n && !bill.description)
    || bill.total < 0n || bill.total > 9223372036854775807n);
  const eligible = reviewed.filter((bill) => bill.items.length > 0 && bill.total > 0n);
  const studentsReviewed = new Set(reviewed.map((bill) => bill.studentId)).size;
  const subtotal = reviewed.reduce((sum, bill) => sum + bill.subtotal, 0n);
  const units = reviewed.reduce((sum, bill) => sum + bill.items.reduce((quantity, line) => quantity + line.quantity, 0), 0);
  const adjustmentTotal = reviewed.reduce((sum, bill) => sum + bill.amount, 0n);
  const pendingLessons = reviewed.flatMap((bill) => bill.pendingLessons.map((lesson) => ({ ...lesson, student: bill.student, studentId: bill.studentId })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.student.localeCompare(b.student));
  const selectedStudent = !enrollmentFee && students.find((option) => option.value === student);
  const emptyText = selectedStudent
    ? `${selectedStudent.label} has no eligible enrollment in the selected period.`
    : "Try another student, class or period.";
  const amountPending = sessions && drafts?.attendancePending;

  async function handlePreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canPreview) return;
    const selection: Selection = { classId, ...(student && (enrollmentFee ? { enrollmentId: student } : { studentId: student })),
      ...(monthly ? { month } : sessions ? { startsOn, endsOn } : {}),
      ...(prepaid ? { packageSessions: Number(packageSessions), packageAmount: packageAmount.trim() || undefined } : {}) };
    setBusy(true);
    setError("");
    setDrafts(null);
    setOpenRows([]);
    setAdjustments({});
    try { setDrafts(await preview(() => previewBills(selection))); }
    catch (error) { setError(billingError(error)); }
    finally { setBusy(false); }
  }

  async function issue() {
    if (busy || !drafts || drafts.attendancePending || invalid || !eligible.length) return;
    setBusy(true);
    setError("");
    try {
      const changes = reviewed.filter((bill) => bill.amount !== 0n)
        .map((bill) => ({ enrollmentId: bill.id, amountDelta: bill.amount.toString(), description: bill.description }));
      const result = await mutate(() => issueBills(drafts!.selection, drafts!.revision, changes));
      onIssue(result.bills.length);
    } catch (error) {
      if (error instanceof ApiError && error.code === "ATTENDANCE_PENDING") {
        setDrafts({ ...drafts, attendancePending: true });
        try {
          const updated = await preview(() => previewBills(drafts!.selection));
          setDrafts({ ...updated, attendancePending: true });
        } catch {
          setError("Attendance changed. Preview charges again to see the latest lessons.");
        }
      } else {
        setError(billingError(error));
      }
    }
    finally { setBusy(false); }
  }

  return (
    <Dialog open size="lg" className="tuition-generate-dialog" title="Generate bills" onClose={() => { if (!busy) onClose(); }}>
      <form id="tuition-preview-form" className="tuition-preview-form" onSubmit={handlePreview} onChange={() => setDrafts(null)}>
        <fieldset disabled={busy} className="tuition-fields tuition-input-group">
          <BillingPicker label="Class" hint={TUITION_POLICY_LABELS[cls.tuitionPolicy]} options={classOptions(classes)} value={classId}
            disabled={busy} onSelect={(value) => {
            if (value === classId) return;
            setClassId(value);
            setStudent((previous) => previous ? undefined : "");
            setPackageSessions("");
            setPackageAmount("");
            setDrafts(null);
            setError("");
          }} />
          {monthly && <DatePicker label="Billing month" precision="month-grid" value={`${month}-01`}
            onChange={(day) => { setMonth(day.slice(0, 7)); setDrafts(null); setError(""); }} />}
          {sessions && <>
            <DatePicker label="Start date" value={startsOn} max={endsOn}
              onChange={(day) => { setStartsOn(day); setDrafts(null); setError(""); }} />
            <DatePicker label="End date" value={endsOn} min={startsOn}
              onChange={(day) => { setEndsOn(day); setDrafts(null); setError(""); }} />
          </>}
          <BillingPicker key={enrollmentKey} label={enrollmentFee ? "Enrollment" : "Student"}
            error={invalidSelection ? period ? "Choose a student in this period." : "Choose an enrollment for this class." : undefined}
            hint={enrollmentResult?.data && !students.length ? prepaid ? "No enrollments eligible for a new package."
              : period ? "No students are enrolled in this period." : undefined : undefined}
            disabled={busy || !enrollmentResult?.data || (!studentOptions.length && !outsideOptions.length)}
            options={studentOptions} outside={outsideOptions} value={student ?? "unselected"}
            onSelect={(value) => {
              if (value === student) return;
              setStudent(value);
              setDrafts(null);
              setError("");
            }} />
          {prepaid && <>
            <TextField label="Package sessions" type="number" min={1} max={2147483647} step={1} required
              value={packageSessions} onChange={(event) => setPackageSessions(event.target.value)} />
            <TextField label="Package price (VND)" inputMode="numeric" pattern="[0-9]+"
              hint="Leave blank to use the applicable tuition price."
              value={packageAmount} onChange={(event) => setPackageAmount(event.target.value)} />
          </>}
        </fieldset>
        <div className="tuition-preview-action"><Button type="submit" disabled={!canPreview}>Preview charges</Button></div>
      </form>
      {!enrollmentResult?.data && <RequestState error={enrollmentResult?.error} loading="Loading enrollments…" onRetry={() => void enrollmentResult.refetch()} />}
      {error && <Banner tone="danger" title={error} />}
      {busy && <p role="status">{drafts ? "Issuing bills…" : "Calculating tuition…"}</p>}
      {drafts && <div className="tuition-review">
        <div className="tuition-stack">
          {drafts.attendancePending && (
            <Banner tone="danger" title="Complete attendance before issuing bills">
              Record pending attendance for the selected students, then preview charges again.{" "}
              <Link to={`/tutor/attendance?classId=${classId}`}>Open Attendance</Link>
              {pendingLessons.length > 0 && <ul className="tuition-pending-lessons">
                {pendingLessons.map((lesson) => <li key={`${lesson.id}-${lesson.studentId}`}>
                  <Link to={`/tutor/attendance?${new URLSearchParams({
                    classId, lessonId: lesson.id, date: lesson.date, studentId: lesson.studentId,
                  })}`}>{lesson.student} · {dateLabel(lesson.date)} at {lesson.time}</Link>
                </li>)}
              </ul>}
            </Banner>
          )}
          {reviewed.length === 0 && <EmptyState title="No eligible charges" body={emptyText} />}
          {reviewed.map((bill) => {
            const value = adjustments[bill.id] ?? { amount: "", description: "" };
            const change = (field: "amount" | "description", input: string) =>
              setAdjustments((current) => ({ ...current, [bill.id]: { ...value, [field]: input } }));
            const expanded = openRows.includes(bill.id);
            const hasDetails = bill.lines.length > 0 || bill.items.length > 0;
            const hasPending = bill.pendingLessons.length > 0;
            const existingBillId = bill.existingMonthlyBillId ?? bill.existingFixedFeeBillId;
            const alreadyBilled = existingBillId || (bill.lines.length > 0 && bill.lines.every(line => line.exclusion === "ALREADY_BILLED"));
            const status = hasPending ? sessions ? "Attendance pending" : "Issuance blocked"
              : alreadyBilled ? "Already billed"
              : bill.total > 0n ? "Charges calculated"
              : sessions && !hasDetails ? "No lessons in this period"
              : sessions && !bill.items.length ? "No billable lessons in this period" : "No charges";
            const Summary = hasDetails ? "button" : "div";
            return (
              <section key={bill.id} className="tuition-stack tuition-student-review" aria-label={`Charges for ${bill.student}`}>
                <Summary className="tuition-review-toggle" {...(hasDetails ? {
                  type: "button", "aria-expanded": expanded, "aria-controls": `tuition-review-${bill.id}`,
                  onClick: () => setOpenRows((current) => expanded ? current.filter((id) => id !== bill.id) : [...current, bill.id]),
                } as const : {})}>
                  <span><strong>{bill.student}</strong><small>{periodLabel(bill)}</small>
                    <Badge tone={hasPending ? "warning" : bill.total > 0n ? "success" : "neutral"}>{status}</Badge>
                  </span>
                  <span>{!(hasPending && sessions) && !alreadyBilled && <strong>{formatMoney(bill.total)}</strong>}
                    {hasDetails && <small>{expanded ? "Hide details" : "Review details"}</small>}
                  </span>
                </Summary>
                {existingBillId && <p className="tuition-muted">
                  {bill.existingMonthlyBillId ? `Already billed for ${monthLabel(bill.startsOn.slice(0, 7))}.`
                    : "This enrollment fee has already been billed."}{" "}
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => onViewBill(existingBillId)}>View bill</Button>
                </p>}
                {hasDetails && <div id={`tuition-review-${bill.id}`} className={expanded ? "tuition-stack" : undefined} hidden={!expanded}>
                {expanded && <>
                {bill.lines.length > 0 && <ReviewTable bill={bill} sessions={sessions} />}
                {bill.items.length > 0 && <div className="tuition-fields">
                  <TextField label={`Adjustment for ${bill.student} (VND)`} inputMode="numeric" disabled={busy} value={value.amount}
                    hint="Use a negative amount for a discount or a positive amount for an additional fee."
                    error={bill.invalidAmount ? "Enter a whole VND amount." : undefined}
                    onChange={(event) => change("amount", event.target.value)} />
                  <TextField label="Adjustment description" disabled={busy} maxLength={500} value={value.description} error={bill.amount !== 0n && !bill.description ? "Enter a reason for this adjustment." : undefined} onChange={(event) => change("description", event.target.value)} />
                </div>}
                {bill.total < 0n && <Banner tone="danger" title="The total cannot be negative." />}
                {bill.total === 0n && bill.items.length > 0 && <p className="tuition-muted">No bill will be issued for this student.</p>}
                </>}
                </div>}
              </section>
            );
          })}
        </div>
        <Card as="aside" className="tuition-stack tuition-summary">
          <h2>Bill summary</h2>
          <dl>
            <div><dt>Students reviewed</dt><dd>{studentsReviewed}</dd></div>
            <div><dt>{drafts.attendancePending ? "Issuance" : "Bills to issue"}</dt><dd>{drafts.attendancePending ? "Blocked" : eligible.length}</dd></div>
            <div><dt>{amountPending ? "Calculated subtotal" : "Tuition subtotal"}</dt><dd>{amountPending && subtotal === 0n ? "—" : formatMoney(subtotal)}</dd></div>
            <div><dt>{cls.tuitionPolicy === "HOURLY" ? "Billable hours" : sessions ? "Chargeable sessions" : "Fee items"}</dt><dd>{units}</dd></div>
            <div><dt>Adjustments</dt><dd>{formatMoney(adjustmentTotal)}</dd></div>
            <div className="tuition-summary-total"><dt>Amount due</dt><dd>{amountPending ? "Attendance pending" : formatMoney(subtotal + adjustmentTotal)}</dd></div>
          </dl>
          <Button disabled={busy || drafts.attendancePending || invalid || eligible.length === 0} onClick={() => void issue()}>
            {drafts.attendancePending ? "Issuance blocked" : eligible.length ? `Issue ${eligible.length} ${eligible.length === 1 ? "bill" : "bills"}` : "Issue bills"}
          </Button>
        </Card>
      </div>}
    </Dialog>
  );
}

function BillDialog({ bill, onClose, onSave }: { bill: Bill; onClose: () => void; onSave: (message: string) => void }) {
  const mutate = useServerAction([["billing"], ["dashboard"]]);
  const [action, setAction] = useState<"detail" | "payment" | "void">("detail");
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [paidOn, setPaidOn] = useState(() => vietnamDay());
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || bill.status !== "unpaid") return;
    setBusy(true);
    setError("");
    try {
      if (action === "payment" && paidOn && paidOn <= vietnamDay()) {
        await mutate(() => recordPayment(bill.id, { method, paidAt: paidOn, amount: bill.total.toString(), note: note.trim() || undefined }));
        onSave("Payment recorded.");
      } else if (action === "void" && reason.trim()) {
        await mutate(() => voidBill(bill.id, reason.trim()));
        onSave("Bill voided.");
      }
    } catch (error) { setError(billingError(error)); }
    finally { setBusy(false); }
  }

  return (
    <Dialog key={action} open size={action === "detail" ? "lg" : "sm"} variant={action === "detail" ? "drawer" : "dialog"}
      className={action === "detail" ? "tuition-detail-drawer" : undefined}
      title={{ detail: bill.reference, payment: "Record payment", void: "Void bill" }[action]}
      onClose={() => { if (busy) return; if (action === "detail") onClose(); else { setAction("detail"); setError(""); } }}
      footer={action === "detail" ? bill.status === "unpaid" && (
        <>
          <Button variant="danger" onClick={() => setAction("void")}>Void bill</Button>
          <Button onClick={() => setAction("payment")}>Record payment</Button>
        </>
      ) : (
        <>
          <Button variant="secondary" disabled={busy} onClick={() => { setAction("detail"); setError(""); }}>Back</Button>
          <Button type="submit" form="tuition-bill-action" variant={action === "void" ? "danger" : undefined}
            disabled={busy || (action === "void" ? !reason.trim() : !paidOn || paidOn > vietnamDay())}>{action === "void" ? "Confirm void" : "Save payment"}</Button>
        </>
      )}>
      <div className="tuition-stack">
        {error && <Banner tone="danger" title={error} />}
        {action === "detail" ? <BillBreakdown bill={bill} /> : <p className="tuition-muted">{bill.reference} · {bill.student} · {formatMoney(bill.total)} due</p>}
        {bill.voidReason && <Banner tone="info" title="Bill voided">{bill.voidReason}</Banner>}
        {bill.payment && (
          <Banner tone="success" title={`Paid ${formatMoney(bill.payment.amount)}`}>
            {dateLabel(bill.payment.paidOn)} · {PAYMENT_LABELS[bill.payment.method]}
            {bill.payment.note && <p>{bill.payment.note}</p>}
          </Banner>
        )}
        {action !== "detail" && (
          <form id="tuition-bill-action" onSubmit={save}><fieldset disabled={busy} className="tuition-fields tuition-input-group">
            {action === "void" ? (
              <TextField label="Reason for voiding" className="tuition-field-wide" multiline required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
            ) : (
              <>
                <Select label="Payment method" value={method} options={Object.entries(PAYMENT_LABELS).map(([value, label]) => ({ value, label }))} onChange={(event) => setMethod(event.target.value as PaymentMethod)} />
                <DatePicker label="Date received" max={vietnamDay()} value={paidOn} onChange={setPaidOn} />
                <TextField label="Full payment amount" readOnly value={formatMoney(bill.total)} />
                <TextField label="Note (optional)" maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
              </>
            )}
          </fieldset></form>
        )}
      </div>
    </Dialog>
  );
}

function BillDetails({ id, onClose, onSave }: { id: string; onClose: () => void; onSave: (message: string) => void }) {
  const detail = useBillingQuery("bill", id, billDetail);
  return detail?.data ? <BillDialog bill={detail.data} onClose={onClose} onSave={onSave} />
    : <Dialog open title="Bill details" onClose={onClose}>
      <RequestState error={detail?.error} loading="Loading bill…" onRetry={() => void detail.refetch()} />
    </Dialog>;
}

export function TuitionPage() {
  const [tab, setTab] = useState("bills");
  const [classId, setClassId] = useState("");
  const [recipient, setRecipient] = useState<{ kind: "student" | "search"; value: string }>({ kind: "student", value: "" });
  const [timeFilter, setTimeFilter] = useState<TimeFilter>("all");
  const [customPeriod, setCustomPeriod] = useState<DateRange | null>(null);
  const [editingPeriod, setEditingPeriod] = useState(false);
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState<{ key: string; direction: "asc" | "desc" }>({ key: "issued", direction: "desc" });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [generating, setGenerating] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [notice, setNotice] = useState("");
  const options = useBillingQuery("options", "", billingOptions);
  const classes = options?.data?.classes ?? [];
  const students = options?.data?.students ?? [];
  const query = new URLSearchParams({ view: tab === "payments" ? "payments" : "bills",
    sort: sort.key, direction: sort.direction, page: String(page), pageSize: String(pageSize) });
  if (classId) query.set("classId", classId);
  if (recipient.value) query.set(recipient.kind === "student" ? "studentId" : "search", recipient.value);
  const period = timeFilter === "custom" ? customPeriod : presetPeriod(timeFilter);
  if (period) {
    query.set("startsOn", period.startsOn);
    query.set("endsOn", period.endsOn);
  }
  if (status && tab === "bills") query.set("status", status.toUpperCase());
  const isHistory = tab === "payments";
  const bills = useBillingQuery("bills", tab === "bills" ? query.toString() : "view=bills&pageSize=10", listBills);
  const receipts = useBillingQuery("payments", isHistory ? query.toString() : null, listPaymentHistory);
  const result = isHistory ? receipts : bills;
  const visible = result?.data?.items ?? [];
  const total = result?.data?.total ?? 0;
  const summary = bills?.data?.summary;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const first = (page - 1) * pageSize;

  function issue(count: number) {
    setGenerating(false);
    setPage(1);
    setTab("bills");
    setNotice(`${count} ${count === 1 ? "bill" : "bills"} issued.`);
  }

  function save(message: string) {
    setSelected(undefined);
    setNotice(message);
  }

  function sortBy(key: string) {
    setSort({ key, direction: sort.key === key && sort.direction === "asc" ? "desc" : "asc" });
    setPage(1);
  }

  return (
    <div className="tuition-stack">
      <PageHeader title="Tuition & Payments"
        actions={<Button icon="plus" disabled={!classes.length} onClick={() => setGenerating(true)}>Generate bills</Button>} />
      {!options?.data && <RequestState error={options?.error} loading="Loading classes and students…" onRetry={() => void options.refetch()} />}
      {options?.data && !classes.length && <p className="tuition-muted">Create a class before generating bills.</p>}
      {notice && <Banner tone="success" title={notice} onDismiss={() => setNotice("")} />}
      <div className="tuition-stats">
        <StatCard label="Total billed" value={summary ? formatMoney(BigInt(summary.totalBilled)) : "—"} />
        <StatCard label="Payments recorded" value={summary ? formatMoney(BigInt(summary.paymentsRecorded)) : "—"} />
        <StatCard label="Outstanding" value={summary ? formatMoney(BigInt(summary.outstanding)) : "—"} tone="accent" />
      </div>
      <Tabs tabs={tabs} activeId={tab} onChange={(id) => { setTab(id); setPage(1); }}
        idPrefix="tutor-tuition" className="tuition-tabs" aria-label="Tuition records" />
      {tab === "prepaid" && !options?.error && <PrepaidSessions classes={options?.data?.classes} />}
      {tab !== "prepaid" && <Card as="section" className="tuition-stack" role="tabpanel" id={`tutor-tuition-panel-${tab}`} aria-labelledby={`tutor-tuition-tab-${tab}`}>
        <div className="tuition-fields tuition-filters">
          <BillingPicker label="Search" placeholder="Search by student or reference…"
            options={[{ value: "", label: "All students" }, ...students.map(({ id, fullName, phone }) => ({
              value: id, label: fullName, phone, detail: phone ?? undefined,
            }))]}
            value={recipient.kind === "student" ? recipient.value : ""}
            searchValue={recipient.kind === "search" ? recipient.value : undefined}
            onSelect={(value) => { setRecipient({ kind: "student", value }); setPage(1); }}
            onSearch={(value) => { setRecipient({ kind: "search", value }); setPage(1); }} />
          <BillingPicker label="Class" options={[{ value: "", label: "All classes" }, ...classOptions(classes)]} value={classId}
            onSelect={(value) => { setClassId(value); setPage(1); }} />
          <Select label={isHistory ? "Payment date" : "Billing period"} options={timeFilters} value={timeFilter}
            onChange={(event) => {
              const value = event.target.value as TimeFilter;
              if (value === "custom") setEditingPeriod(true);
              else { setTimeFilter(value); setPage(1); }
            }} />
          {!isHistory && <Select label="Status" value={status} options={[
            { value: "", label: "All statuses" }, { value: "unpaid", label: "Unpaid" }, { value: "paid", label: "Paid" }, { value: "void", label: "Void" },
          ]} onChange={(event) => { setStatus(event.target.value); setPage(1); }} />}
        </div>
        {(result?.data || timeFilter === "custom") && <div className="tuition-results-meta">
          {result?.data && <p className="page-header__desc" role="status">{visible.length ? `${first + 1}–${first + visible.length} of ${total}` : `${total} results`}</p>}
          {timeFilter === "custom" && customPeriod && <div className="tuition-custom-selection">
            <span>{periodLabel(customPeriod)}</span>
            <button type="button" className="class-detail__action" onClick={() => setEditingPeriod(true)}>Edit dates</button>
          </div>}
        </div>}
        {!result?.data ? <RequestState error={result?.error} loading="Loading billing records…" onRetry={() => void result.refetch()} /> : <>
        {isHistory ? <Table<PaymentReceipt> rowKey="id" rows={receipts?.data?.items ?? []} caption="Payment history"
          sortKey={sort.key} sortDir={sort.direction} onSort={sortBy}
          empty={<EmptyState title="No matching payments" body="Try changing the filters." />}
          columns={[
            { key: "reference", header: "Reference", sortable: true },
            { key: "kind", header: "Type", render: receipt => receipt.kind === "PREPAID" ? `Prepaid package · ${receipt.sessions} sessions` : "Bill payment" },
            { key: "student", header: "Student", strong: true, sortable: true },
            { key: "className", header: "Class" },
            { key: "issued", header: "Date received", sortable: true, render: receipt => dateLabel(vietnamDay(receipt.paidAt)) },
            { key: "method", header: "Method", render: receipt => PAYMENT_LABELS[receipt.method] },
            { key: "total", header: "Amount", align: "right", sortable: true, render: receipt => formatMoney(BigInt(receipt.amount)) },
            { key: "note", header: "Note", render: receipt => receipt.note || "—" },
          ]}
          rowActions={receipt => <Button size="sm" variant="ghost"
            onClick={() => setSelected(receipt.id)} aria-label={`View ${receipt.reference} for ${receipt.student}`}>View bill</Button>} />
        : <Table<Bill> rowKey="id" rows={bills?.data?.items ?? []} caption="Tuition bills"
          sortKey={sort.key} sortDir={sort.direction} onSort={sortBy}
          onRowClick={(bill) => setSelected(bill.id)} selectedKey={selected}
          empty={<EmptyState title="No matching bills" body="Try changing the filters." />}
          columns={[
            { key: "reference", header: "Bill reference", sortable: true },
            { key: "student", header: "Student", strong: true, sortable: true },
            { key: "class", header: "Class", render: (bill) => bill.className },
            { key: "period", header: "Billing period", render: periodLabel },
            { key: "issued", header: "Issued", sortable: true, render: (bill) => dateLabel(bill.issuedOn) },
            { key: "state", header: "Status", render: (bill) => {
              const state = bill.status;
              return state === "void" ? <Badge tone="neutral">Void</Badge> : <StatusBadge status={state} />;
            } },
            { key: "total", header: "Amount", align: "right", sortable: true, render: (bill) => formatMoney(bill.total) },
          ]}
          rowActions={(bill) => <Button size="sm" variant="ghost" onClick={() => setSelected(bill.id)} aria-label={`View ${bill.reference} for ${bill.student}`}>View bill</Button>} />}
          <div className="tuition-pagination">
            <Select label="Rows per page" value={String(pageSize)} options={[10, 20, 50].map((size) => ({ value: String(size), label: String(size) }))}
              onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }} />
            {page > pageCount ? <Button onClick={() => setPage(pageCount)}>Return to last page</Button> : <Pagination page={page} pageCount={pageCount} onChange={setPage} aria-label="Tuition pages" />}
          </div>
        </>}
      </Card>}
      {editingPeriod && <CustomPeriodDialog value={customPeriod} onClose={() => setEditingPeriod(false)} onApply={(range) => {
        setCustomPeriod(range);
        setTimeFilter("custom");
        setEditingPeriod(false);
        setPage(1);
      }} />}
      {generating && classes.length > 0 && <GenerateDialog classes={classes} onClose={() => setGenerating(false)} onIssue={issue}
        onViewBill={(id) => { setGenerating(false); setSelected(id); }} />}
      {selected && <BillDetails key={selected} id={selected} onClose={() => setSelected(undefined)} onSave={save} />}
    </div>
  );
}
