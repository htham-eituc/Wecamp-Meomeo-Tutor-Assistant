import { useState } from "react";
import { EmptyState } from "../../components/common/empty-state";
import { Badge, Banner, Button, Card, Pagination, Select, StatCard, Table } from "../../components/ui";
import { formatDMY, parseISO } from "../../lib/date";
import { BillingPicker } from "./billing-picker";
import { PrepaidDetails } from "./prepaid-details";
import { classEnrollments, prepaidHistory, useBillingQuery, type BillingClass, type Enrollment, type Ledger } from "./tuition-api";

type Balance = Pick<Ledger, "credited" | "used" | "remaining">;
type PrepaidEnrollment = Enrollment & { classId: string; balance: Balance };

const pageSize = 10;
const sortColumns = ["student", "class", "credited", "used", "remaining"] as const;
type SortColumn = typeof sortColumns[number];

const statuses = {
  available: { label: "Available", tone: "success" },
  low: { label: "Low balance", tone: "warning" },
  empty: { label: "No credits", tone: "danger" },
} as const;
const balanceStatus = (remaining: number) => remaining > 2 ? "available" : remaining > 0 ? "low" : "empty";

async function loadOverview(key: string) {
  const classIds = JSON.parse(key) as string[];
  const enrollments: (Enrollment & { classId: string })[] = [];
  const batchSize = 6;

  for (let i = 0; i < classIds.length; i += batchSize) {
    const classes = await Promise.all(classIds.slice(i, i + batchSize).map(async (classId) => {
      const { items } = await classEnrollments(classId);
      return items.map((item) => ({ ...item, classId }));
    }));
    enrollments.push(...classes.flat());
  }

  const rows: PrepaidEnrollment[] = [];
  for (let i = 0; i < enrollments.length; i += batchSize) {
    rows.push(...await Promise.all(enrollments.slice(i, i + batchSize).map(async (entry) => {
      const { credited, used, remaining } = await prepaidHistory(entry.id);
      return { ...entry, balance: { credited, used, remaining } };
    })));
  }
  return rows;
}

export function PrepaidSessions({ classes }: { classes: BillingClass[] | undefined }) {
  const eligible = classes?.filter((cls) => cls.tuitionPolicy === "PREPAID_PACKAGE");
  const classNames = new Map(eligible?.map(({ id, name }) => [id, name]));
  const [classId, setClassId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState<{ key: SortColumn; direction: "asc" | "desc" }>({ key: "student", direction: "asc" });
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [updatedBalances, setUpdatedBalances] = useState<Record<string, Balance>>({});

  const result = useBillingQuery(eligible?.length ? JSON.stringify(eligible.map(({ id }) => id)) : null, loadOverview, retry);
  const rows = (result?.data ?? []).map((row) => ({
    ...row,
    ...row.balance,
    ...updatedBalances[row.id],
    studentName: row.student.fullName,
    className: classNames.get(row.classId) ?? "",
  }));
  const selected = rows.find((row) => row.id === selectedId);
  const students = Array.from(new Map(rows.map(({ student }) => [student.id, student])).values())
    .sort((left, right) => left.fullName.localeCompare(right.fullName, "vi"));
  const filtered = rows.filter((row) => (!classId || classId === row.classId)
    && (!status || status === balanceStatus(row.remaining)) && (!studentId || studentId === row.student.id));
  filtered.sort((left, right) => {
    const by = sort.key === "student" ? left.studentName.localeCompare(right.studentName, "vi")
      : sort.key === "class" ? left.className.localeCompare(right.className, "vi") : left[sort.key] - right[sort.key];
    return by * (sort.direction === "asc" ? 1 : -1) || left.id.localeCompare(right.id);
  });

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const offset = (currentPage - 1) * pageSize;
  const visible = filtered.slice(offset, offset + pageSize);
  const ready = !!result?.data || eligible?.length === 0;

  function updateBalance(id: string, { credited, used, remaining }: Balance) {
    setUpdatedBalances((current) => ({ ...current, [id]: { credited, used, remaining } }));
  }

  return (
    <section className="tuition-stack tuition-prepaid" role="tabpanel" id="tutor-tuition-panel-prepaid" aria-labelledby="tutor-tuition-tab-prepaid">
      <div className="tuition-section-heading"><h2>Prepaid sessions</h2></div>
      <div className="tuition-stats">
        <StatCard label="Prepaid enrollments" value={ready ? String(rows.length) : "—"} />
        <StatCard label="Remaining credits" value={ready ? String(rows.reduce((sum, row) => sum + row.remaining, 0)) : "—"} />
        <StatCard label="Low or empty balances" value={ready ? String(rows.filter((row) => row.remaining <= 2).length) : "—"} tone="accent" />
      </div>
      <Card as="section" className="tuition-stack">
        {result?.error ? <Banner tone="danger" title="Could not load prepaid balances">
          {result.error} <Button variant="secondary" size="sm" onClick={() => {
            setUpdatedBalances({});
            setRetry((value) => value + 1);
          }}>Retry</Button>
        </Banner> : !ready ? <p role="status">Loading prepaid enrollments...</p>
          : !rows.length ? <EmptyState title="No prepaid package enrollments" body="Enroll a student in a class that uses the Prepaid package policy." />
          : <>
            <div className="tuition-fields tuition-filters">
              <BillingPicker label="Student" value={studentId} options={[{ value: "", label: "All students" },
                ...students.map(({ id, fullName, phone }) => ({ value: id, label: fullName, phone, detail: phone ?? undefined }))]}
                onSelect={(value) => { setStudentId(value); setPage(1); }} />
              <BillingPicker label="Class" value={classId} options={[{ value: "", label: "All classes" },
                ...Array.from(classNames, ([value, label]) => ({ value, label }))]}
                onSelect={(value) => { setClassId(value); setPage(1); }} />
              <Select label="Balance status" value={status} options={[{ value: "", label: "All balances" },
                ...Object.entries(statuses).map(([value, { label }]) => ({ value, label }))]}
                onChange={(event) => { setStatus(event.target.value); setPage(1); }} />
            </div>
            <p className="page-header__desc" role="status">{visible.length ? `${offset + 1}–${offset + visible.length} of ${filtered.length} enrollments` : "0 enrollments"}</p>
            <Table className="tuition-prepaid-table" caption="Prepaid enrollments" rows={visible} rowKey="id"
              sortKey={sort.key} sortDir={sort.direction} onSort={(key) => {
                const column = sortColumns.find((value) => value === key);
                if (!column) return;
                setSort({ key: column, direction: sort.key === column && sort.direction === "asc" ? "desc" : "asc" });
                setPage(1);
              }}
              selectedKey={selectedId} onRowClick={(row) => setSelectedId(row.id)}
              empty={<EmptyState title="No matching enrollments" body="Try a different search or filter." />}
              columns={[
                { key: "student", header: "Student", sortable: true, strong: true, render: (row) => row.studentName },
                { key: "class", header: "Class", sortable: true, render: (row) => <>
                  {row.className}<small className="tuition-cell-note">Enrolled {formatDMY(parseISO(row.startsOn))}
                    {row.endsOn && " to " + formatDMY(parseISO(row.endsOn))}</small>
                </> },
                { key: "credited", header: "Credited", align: "right", sortable: true },
                { key: "used", header: "Used", align: "right", sortable: true },
                { key: "remaining", header: "Remaining", align: "right", sortable: true, render: (row) => <strong>{row.remaining}</strong> },
                { key: "status", header: "Status", render: (row) => {
                  const state = statuses[balanceStatus(row.remaining)];
                  return <Badge tone={state.tone}>{state.label}</Badge>;
                } },
              ]}
              rowActions={(row) => <Button size="sm" variant="secondary"
                aria-label={`View prepaid details for ${row.studentName} in ${row.className}, enrolled ${formatDMY(parseISO(row.startsOn))}`}
                onClick={() => setSelectedId(row.id)}>View</Button>} />
            {pageCount > 1 && (
              <Pagination className="tuition-prepaid-pagination" page={currentPage} pageCount={pageCount}
                onChange={setPage} aria-label="Prepaid enrollment pages" />
            )}
          </>}
      </Card>
      {selected && <PrepaidDetails key={selected.id} enrollmentId={selected.id} student={selected.studentName} className={selected.className}
        onClose={() => setSelectedId(undefined)} onBalance={updateBalance} />}
    </section>
  );
}
