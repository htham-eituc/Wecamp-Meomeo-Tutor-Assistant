import { fuzzySearch } from "@wecamp/search";
import { useContext, useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import { Badge, Banner, Button, Card, Dialog, Menu, Pagination, Select, StatusBadge, Table, Tabs, TextField, type TableColumn } from "../../components/ui";
import { ClassCodeDialog } from "../../features/classes/class-code-dialog";
import { ClassFormDialog } from "../../features/classes/class-form-dialog";
import { ClassListContext } from "../../features/classes/class-list";
import { EnrollmentsDialog } from "../../features/students/enrollments-dialog";
import { listEnrollments, type Enrollment } from "../../features/students/enrollment-service";
import { invitationClassNames } from "../../features/students/invitation-classes";
import { InviteDialog } from "../../features/students/invite-dialog";
import { StudentAccountBadge } from "../../features/students/student-account-badge";
import { inviteActions } from "../../features/students/student-account";
import { StudentDetailsDrawer } from "../../features/students/student-details-drawer";
import { StudentFormDialog } from "../../features/students/student-form-dialog";
import { getStudent, listStudents, updateStudent, type Student } from "../../features/students/student-service";
import { formatVND } from "../../lib/format";
import { ApiError } from "../../services/api";
import { CLASS_TYPE_LABELS, TUITION_POLICY_LABELS, TUITION_POLICY_SHORT, fetchClass, fetchClassMembers, type ClassEnrollment, type ClassItem, type ClassMembers } from "../../services/class-service";

const PAGE_SIZE = 10;
const timeFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type StudentAction = "profile" | "invite" | "add" | "edit" | "end";
type StudentDialog =
  | { kind: "profile" | "manage" | "add"; student: Student }
  // classNames is set when the editor was opened from an invitation, to return there afterwards.
  | { kind: "edit-student"; student: Student; classNames?: string[] }
  | { kind: "invite"; student: Student; classNames: string[] }
  | { kind: "edit" | "end"; student: Student; enrollment: Enrollment };

export function TutorClassMembersPage() {
  const { classId = "" } = useParams();
  const navigate = useNavigate();
  const classList = useContext(ClassListContext);
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "students" ? "students" : "overview";
  const [data, setData] = useState<ClassMembers | null>(null);
  const [cls, setClass] = useState<ClassItem | null>(null);
  const [error, setError] = useState<"missing" | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState("active");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<StudentDialog | null>(null);
  const [codeOpen, setCodeOpen] = useState(false);
  const [editClassOpen, setEditClassOpen] = useState(false);
  const [actionError, setActionError] = useState("");
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [studentDirectory, setStudentDirectory] = useState<Student[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchClass(classId), fetchClassMembers(classId)]).then(([currentClass, members]) => {
      if (!cancelled) {
        setClass(currentClass);
        setData(members);
        setError(null);
      }
    }).catch((cause: unknown) => {
      if (!cancelled) setError(cause instanceof ApiError && [400, 404].includes(cause.status) ? "missing" : "failed");
    });
    return () => { cancelled = true; };
  }, [classId, attempt]);

  function reload() {
    setError(null);
    setAttempt(value => value + 1);
    void classList?.refresh();
  }

  async function openStudent(action: StudentAction, studentId: string, enrollmentId?: string) {
    if (busy) return;
    setBusy(true);
    setActionError("");
    try {
      const student = await getStudent(studentId);
      if (action === "profile" || action === "add") {
        setPicking(false);
        setDialog({ kind: action, student });
        return;
      }
      const enrollments = await listEnrollments(studentId);
      if (action === "invite") {
        const classNames = invitationClassNames(enrollments);
        if (student.status !== "ACTIVE" || student.linked || !classNames.length) {
          reload();
          throw new Error("This student is no longer eligible for an invitation.");
        }
        setDialog({ kind: "invite", student, classNames });
      } else {
        const enrollment = enrollments.find(e => e.id === enrollmentId && e.classId === classId);
        if (!enrollment || student.status !== "ACTIVE" || enrollment.cancelledAt || enrollment.participationEndsAt) {
          reload();
          throw new Error("This enrollment can no longer be changed.");
        }
        setDialog({ kind: action, student, enrollment });
      }
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function loadDirectory() {
    if (busy) return;
    setBusy(true);
    setActionError("");
    try {
      const students = await listStudents();
      setStudentDirectory(students);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Try again.");
    } finally {
      setBusy(false);
    }
  }

  function openPicker() {
    setPicking(true);
    void loadDirectory();
  }

  async function editStudent(student: Student, classNames?: string[]) {
    if (busy) return;
    setBusy(true);
    setActionError("");
    try {
      setStudentDirectory(await listStudents());
      setDialog({ kind: "edit-student", student, classNames });
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Could not load the student editor.");
    } finally {
      setBusy(false);
    }
  }

  function afterEditing(student: Student, classNames?: string[]) {
    setDialog(classNames ? { kind: "invite", student, classNames } : { kind: "profile", student });
  }

  const visible = fuzzySearch(data?.items.filter(row => !status || row.status === status) ?? [], query, row => [row.student.fullName]);
  const pageCount = Math.ceil(visible.length / PAGE_SIZE);
  const currentPage = Math.max(1, Math.min(page, pageCount));
  const start = (currentPage - 1) * PAGE_SIZE;
  const back = <Button variant="secondary" icon="chevron-left" onClick={() => navigate("/tutor/classes")}>All classes</Button>;
  const columns: TableColumn<ClassEnrollment>[] = [
    { key: "student", header: "Student", strong: true, render: ({ student }) => (
      <div className="class-detail__enrollment">
        <button type="button" className="student-profile-link" disabled={busy} onClick={() => void openStudent("profile", student.id)}>
          {student.fullName}
        </button>
        <span className="class-detail__mobile-account"><StudentAccountBadge {...student} /></span>
      </div>
    ) },
    { key: "enrollment", header: "Enrollment", render: row => (
      <div className="class-detail__enrollment">
        <StatusBadge status={row.status} />
        <span>{timeFormat.format(new Date(row.startsOn))}{row.endsOn ? ` – ${timeFormat.format(new Date(row.endsOn))}` : " · Ongoing"}</span>
      </div>
    ) },
    { key: "access", header: "Account access", render: ({ student }) => <StudentAccountBadge {...student} /> },
  ];

  if (!data || !cls) return (
    <>
      <PageHeader title="Class" actions={back} />
      {error === "missing" ? <EmptyState title="Class not found" body="Choose a class from your list." />
        : error ? <Banner tone="danger" title="Could not load class"><Button size="sm" variant="secondary" onClick={reload}>Try again</Button></Banner>
        : <Card padding="lg"><p role="status">Loading class…</p></Card>}
    </>
  );

  const activeCount = data.class.activeStudentCount;
  const upcomingCount = new Set(data.items.filter(row => row.status === "upcoming").map(row => row.student.id)).size;
  const seats = cls.capacity == null ? "" : `, ${cls.capacity} ${cls.capacity === 1 ? "seat" : "seats"}`;
  const classLabel = cls.status[0] + cls.status.slice(1).toLowerCase();

  function closeInvite() {
    setDialog(null);
    reload();
  }

  return (
    <>
      <PageHeader title={cls.name} actions={back} />
      <div className="student-section">
        <div className="student-class-head">
          <span>{CLASS_TYPE_LABELS[cls.classType]}</span><Badge tone="neutral">{classLabel}</Badge>
        </div>
        <Tabs idPrefix="tutor-class" aria-label="Class sections" activeId={tab} onChange={id => setParams(id === "students" ? { tab: id } : {}, { replace: true })}
          tabs={[{ id: "overview", label: "Overview" }, { id: "students", label: "Students", count: data.class.activeStudentCount }]} />
        {error && <Banner tone="danger" title="Could not refresh class"><Button size="sm" variant="secondary" onClick={reload}>Try again</Button></Banner>}
        {actionError && !picking && <Banner tone="danger" title="Could not complete the action">{actionError}</Banner>}

        {tab === "overview" ? (
          <section id="tutor-class-panel-overview" role="tabpanel" aria-labelledby="tutor-class-tab-overview" className="class-detail__grid">
            <Card>
              <div className="class-detail__heading">
                <h2>Class information</h2>
                {cls.status !== "ARCHIVED" && <Button variant="secondary" size="sm"
                  onClick={() => setEditClassOpen(true)}>Edit class</Button>}
              </div>
              <dl className="class-detail__facts class-detail__facts--counts">
                {cls.subject && <div><dt>Subject</dt><dd>{cls.subject}</dd></div>}
                <div className="class-detail__count"><dt>Active students</dt><dd>{activeCount}</dd></div>
                <div className="class-detail__count"><dt>Upcoming students</dt><dd>{upcomingCount}</dd></div>
                <div className="class-detail__count"><dt>Seats</dt><dd>{cls.capacity ?? "No limit"}</dd></div>
                {cls.description && <div><dt>Description</dt><dd className="class-detail__text">{cls.description}</dd></div>}
              </dl>
            </Card>
            <Card>
              <h2>Tuition</h2>
              <dl className="class-detail__facts">
                <div><dt>Policy</dt><dd>{TUITION_POLICY_LABELS[cls.tuitionPolicy]}</dd></div>
                <div><dt>Current amount</dt><dd>{cls.tuitionAmount == null ? "Price not set" : `${formatVND(cls.tuitionAmount)} ${TUITION_POLICY_SHORT[cls.tuitionPolicy]}`}</dd></div>
                {cls.pendingPrice && <div><dt>Scheduled price</dt><dd>{formatVND(cls.pendingPrice.amount)} from {timeFormat.format(new Date(cls.pendingPrice.effectiveFrom))}</dd></div>}
              </dl>
            </Card>
            <Card>
              <div className="class-detail__heading">
                <h2>Class access</h2>
                {(cls.status === "DRAFT" || cls.status === "PUBLISHED") &&
                  <Button variant="secondary" size="sm" onClick={() => setCodeOpen(true)}>Class code</Button>}
              </div>
              <dl className="class-detail__facts">
                <div><dt>Self-enrollment</dt><dd>{cls.selfEnrollmentEnabled ? "Enabled" : "Disabled"}</dd></div>
                <div><dt>Class code</dt><dd>{cls.publicCode ?? "Not generated"}</dd></div>
              </dl>
            </Card>
            <Card>
              <h2>Schedule</h2>
              {data.recurringSchedules.length ? (
                <ul className="class-detail__schedule">{data.recurringSchedules.map((entry, index) =>
                  <li key={index}>{weekdays[entry.weekday - 1]} · {entry.startTime}–{entry.endTime}</li>)}</ul>
              ) : <p>{cls.classType === "FLEXIBLE_PRIVATE" ? "Students book available slots." : "Not scheduled"}</p>}
              <Button variant="secondary" size="sm" onClick={() => navigate("/tutor/calendar")}>Open calendar</Button>
            </Card>
          </section>
        ) : (
          <section id="tutor-class-panel-students" role="tabpanel" aria-labelledby="tutor-class-tab-students" className="student-section">
            <div className="class-detail__heading">
              <div><h2>Students</h2><p>{`${activeCount} active, ${upcomingCount} upcoming${seats}`}</p></div>
              {cls.status === "PUBLISHED" && <Button icon="plus" disabled={busy} onClick={openPicker}>Enroll student</Button>}
            </div>
            {data.items.length === 0 ? <EmptyState title="No enrollments yet" body="Students will appear here after they enroll in this class." /> : (
              <>
                <div className="student-filters">
                  <TextField label="Search students" type="search" icon="search" className="student-filters__search"
                    placeholder="Search by name" value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} />
                  <Select label="Enrollment status" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}
                    options={[
                      { value: "active", label: "Active" }, { value: "upcoming", label: "Upcoming" },
                      { value: "ended", label: "Ended" }, { value: "cancelled", label: "Cancelled" }, { value: "", label: "All statuses" },
                    ]} />
                </div>
                <Table className="class-detail__table" columns={columns} rows={visible.slice(start, start + PAGE_SIZE)} rowKey="id" caption="Class enrollments"
                  empty="No students match your search and filters."
                  rowActions={row => (
                    <div className="class-detail__actions">
                      {row.student.canInvite && <Button variant="secondary" size="sm" disabled={busy}
                        aria-label={`${inviteActions[row.student.inviteState]} for ${row.student.fullName}`}
                        onClick={() => void openStudent("invite", row.student.id)}>{inviteActions[row.student.inviteState]}</Button>}
                      {row.canEdit && <Menu portal label={`Enrollment actions for ${row.student.fullName}`} items={[
                        { label: "Edit enrollment dates", disabled: busy, onSelect: () => void openStudent("edit", row.student.id, row.id) },
                        ...(row.status !== "ended" ? [{ label: "End enrollment", disabled: busy, onSelect: () => void openStudent("end", row.student.id, row.id) }] : []),
                      ]} />}
                    </div>
                  )} />
                {pageCount > 1 && <Pagination page={currentPage} pageCount={pageCount} onChange={setPage} aria-label="Class enrollment pages" />}
              </>
            )}
          </section>
        )}
      </div>

      {codeOpen && <ClassCodeDialog cls={cls} onChange={setClass} onClose={() => setCodeOpen(false)} />}
      {editClassOpen && <ClassFormDialog editingClass={cls} onClose={() => setEditClassOpen(false)}
        onSaved={saved => { setClass(saved); classList?.save(saved); setEditClassOpen(false); reload(); }} />}
      {picking && <ClassStudentPicker students={studentDirectory} busy={busy} error={actionError}
        onSelect={id => void openStudent("add", id)} onRetry={loadDirectory} onClose={() => {
          if (!busy) { setPicking(false); setActionError(""); }
        }} />}
      {dialog?.kind === "profile" && <StudentDetailsDrawer student={dialog.student} busy={busy} error={actionError}
        onClose={() => { if (!busy) { setDialog(null); setActionError(""); } }}
        onEdit={() => void editStudent(dialog.student)} onManageClasses={() => setDialog({ kind: "manage", student: dialog.student })} />}
      {dialog?.kind === "edit-student" && <StudentFormDialog student={dialog.student} existing={studentDirectory ?? []}
        onClose={() => afterEditing(dialog.student, dialog.classNames)}
        onSave={async input => {
          const student = await updateStudent(dialog.student.id, input);
          afterEditing(student, dialog.classNames);
          reload();
        }} />}
      {dialog?.kind === "manage" && <EnrollmentsDialog student={dialog.student} onSaved={reload}
        onClose={() => { setDialog({ kind: "profile", student: dialog.student }); reload(); }} />}
      {dialog?.kind === "invite" && <InviteDialog student={dialog.student} classNames={dialog.classNames}
        copyOnly onBack={closeInvite} onClose={closeInvite}
        onEdit={() => { setDialog(null); void editStudent(dialog.student, dialog.classNames); }} />}
      {dialog?.kind === "add" && <EnrollmentsDialog student={dialog.student}
        initialAction={{ kind: "add", classId, className: cls.name }} onSaved={reload} onClose={() => setDialog(null)} />}
      {(dialog?.kind === "edit" || dialog?.kind === "end") && <EnrollmentsDialog student={dialog.student}
        initialAction={{ kind: dialog.kind, enrollment: dialog.enrollment }} onSaved={reload} onClose={() => setDialog(null)} />}
    </>
  );
}

function ClassStudentPicker({ students, busy, error, onSelect, onClose, onRetry }: {
  students: Student[] | null; busy: boolean; error: string;
  onSelect: (id: string) => void; onClose: () => void; onRetry: () => void;
}) {
  const [query, setQuery] = useState("");
  const [studentId, setStudentId] = useState("");
  const active = students?.filter(student => student.status === "ACTIVE") ?? [];
  const options = fuzzySearch(active, query, student => [student.fullName], student => [student.phone]);
  const selected = active.find(student => student.id === studentId);
  if (selected && !options.some(student => student.id === selected.id)) options.push(selected);
  return (
    <Dialog open title="Enroll student" onClose={onClose}
      footer={<><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button disabled={!selected} loading={busy} onClick={() => onSelect(studentId)}>Continue</Button></>}>
      <div className="student-section">
        {error && <Banner tone="danger" title="Could not load student information">{error}
          {!students && <Button variant="secondary" size="sm" onClick={onRetry}>Try again</Button>}</Banner>}
        {!students && busy && <p role="status">Loading students…</p>}
        {students && active.length === 0 && <EmptyState title="No active students" body="Add or restore a student from Students first." />}
        {active.length > 0 && (
          <>
            <TextField label="Search students" type="search" value={query} onChange={event => setQuery(event.target.value)} />
            <Select label="Student" value={studentId} onChange={event => setStudentId(event.target.value)} options={[
              { value: "", label: "Choose a student" },
              ...options.map(student => ({ value: student.id, label: student.phone ? `${student.fullName} · ${student.phone}` : student.fullName })),
            ]} />
            {options.length === 0 && <p>No students match your search.</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}
