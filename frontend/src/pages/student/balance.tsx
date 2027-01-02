import { useEffect, useMemo, useState } from "react";

import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import { Banner, Card, Select, StatCard, StatusBadge, Table, type TableColumn } from "../../components/ui";
import { BillCard } from "../../features/student-portal/bill-card";
import { RemainingCard } from "../../features/student-portal/remaining-card";
import {
  getStudentBills,
  type StudentBillsSummary,
} from "../../features/student-portal/student-portal-service";
import { useNarrowScreen } from "../../hooks/use-narrow-screen";
import { formatDMY } from "../../lib/date";
import { formatVND } from "../../lib/format";

type PaymentRow = { id: string; paidAt: string; className: string; method: string; amount: number };

const PAYMENT_COLUMNS: TableColumn<PaymentRow>[] = [
  { key: "paidAt", header: "Date", render: (row) => <span className="pw-num">{formatDMY(new Date(row.paidAt))}</span> },
  { key: "className", header: "Class", strong: true },
  { key: "method", header: "Method" },
  {
    key: "amount",
    header: "Amount",
    align: "right",
    render: (row) => <span className="pw-num">{formatVND(row.amount)}</span>,
  },
  {
    key: "status",
    header: "Bill",
    render: () => <StatusBadge status="paid" />,
  },
];

/** Tuition across all the student's classes: bills, what was paid and what is still owed. */
export function StudentBalancePage() {
  const narrow = useNarrowScreen();
  const [data, setData] = useState<StudentBillsSummary | null>(null);
  const [classId, setClassId] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let cancelled = false;
    getStudentBills()
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const classOptions = useMemo(() => {
    const names = new Map<string, string>();
    for (const entry of [...(data?.items ?? []), ...(data?.prepaid ?? [])]) names.set(entry.classId, entry.className);
    return [{ value: "", label: "All classes" }, ...[...names].map(([value, label]) => ({ value, label }))];
  }, [data]);

  const bills = useMemo(
    () => (data?.items ?? []).filter((bill) => !classId || bill.classId === classId),
    [data, classId],
  );
  const totals = useMemo(
    () => bills.reduce((sum, b) => ({ total: sum.total + b.total, paid: sum.paid + b.paid }), { total: 0, paid: 0 }),
    [bills],
  );
  const payments = useMemo<PaymentRow[]>(
    () =>
      bills
        .flatMap((bill) =>
          bill.payment
            ? [{
                id: bill.id,
                paidAt: bill.payment.paidAt,
                className: bill.className,
                method: bill.payment.method === "CASH" ? "Cash" : "Bank transfer",
                amount: bill.payment.amount,
              }]
            : [],
        )
        .sort((a, b) => (a.paidAt < b.paidAt ? 1 : -1)),
    [bills],
  );
  const prepaid = (data?.prepaid ?? []).filter((p) => !classId || p.classId === classId);

  return (
    <>
      <PageHeader
        title="My Tuition"
        actions={
          classOptions.length > 2 ? (
            <Select
              label=""
              aria-label="Filter by class"
              value={classId}
              onChange={(event) => setClassId(event.target.value)}
              options={classOptions}
              className="student-month-select"
            />
          ) : undefined
        }
      />

      {status === "error" && (
        <Banner tone="danger" title="Could not load your tuition">
          Refresh the page to try again.
        </Banner>
      )}

      {status === "loading" && (
        <div className="student-section" aria-busy="true">
          <div className="student-stats-grid">
            <StatCard label="Remaining" value="—" icon="wallet" tone="accent" />
            <StatCard label="Paid" value="—" icon="check-circle" />
          </div>
          <section className="student-history">
            <h2 className="heading">Payment history</h2>
            <p role="status">Loading tuition…</p>
          </section>
        </div>
      )}

      {status === "ready" && data && data.items.length === 0 && prepaid.length === 0 && (
        <EmptyState
          title="No tuition bills yet"
          body="Bills and payment receipts will appear here once your tutor issues them."
        />
      )}

      {status === "ready" && data && (data.items.length > 0 || prepaid.length > 0) && (
        <div className="student-section">
          <div className="student-stats-grid">
            <RemainingCard bills={bills} />
            <StatCard label="Paid" value={formatVND(totals.paid)} hint={`Of ${formatVND(totals.total)} billed`} icon="check-circle" />
            {prepaid.map((p) => (
              <StatCard key={p.classId} label="Prepaid sessions" value={`${p.sessionsLeft} left`} hint={p.className} icon="repeat" />
            ))}
          </div>

          {bills.length === 0 ? (
            <Card padding="lg">
              <p>No tuition bills yet. They will appear here once your tutor issues them.</p>
            </Card>
          ) : (
            <div className="student-bills">
              {bills.map((bill) => (
                <BillCard key={bill.id} bill={bill} />
              ))}
            </div>
          )}

          <section className="student-history">
            <h2 className="heading">Payment history</h2>
            <Table<PaymentRow>
              caption="Payment history"
              rowKey="id"
              rows={payments}
              columns={narrow ? [PAYMENT_COLUMNS[1], PAYMENT_COLUMNS[3], PAYMENT_COLUMNS[4]] : PAYMENT_COLUMNS}
              empty="No payments recorded yet."
            />
          </section>
        </div>
      )}
    </>
  );
}
