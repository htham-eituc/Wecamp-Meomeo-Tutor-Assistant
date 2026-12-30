import { ApiError, type BlockingLesson } from "../../services/api";
import { ArchiveBlockedDialog } from "../../features/students/archive-blocked-dialog";
import { fuzzySearch } from "@wecamp/search";
import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Dialog,
  Pagination,
  Select,
  Table,
  TextField,
  ToastRegion,
  type TableColumn,
  type ToastItem,
} from "../../components/ui";
import { EnrollmentsDialog } from "../../features/students/enrollments-dialog";
import { StudentFormDialog } from "../../features/students/student-form-dialog";
import { useNarrowScreen } from "../../hooks/use-narrow-screen";
import { compareByGivenName } from "../../features/students/validate-student";
import {
  createStudent,
  deleteStudent,
  listStudents,
  setStudentStatus,
  updateStudent,
  type Student,
  type StudentInput,
} from "../../features/students/student-service";

const PAGE_SIZE = 20;

type SortKey = "fullName" | "phone" | "parentName" | "parentPhone";

/** Names sort by given name; other columns as text, with empty values always last. */
function compareStudents(a: Student, b: Student, key: SortKey, dir: "asc" | "desc"): number {
  const sign = dir === "asc" ? 1 : -1;
  if (key === "fullName") return sign * compareByGivenName(a, b);
  const left = a[key];
  const right = b[key];
  if (!left || !right) return left === right ? compareByGivenName(a, b) : left ? -1 : 1;
  return sign * left.localeCompare(right, "vi") || compareByGivenName(a, b);
}

/** An archived student cannot be invited, so their request needs no action. */
const needsCorrection = (student: Student) => student.status === "ACTIVE" && Boolean(student.correctionNote);

function StudentBadges({ student }: { student: Student }) {
  if (student.status === "ARCHIVED") return <Badge tone="neutral">Archived</Badge>;
  return needsCorrection(student) ? <Badge tone="warning">Correction requested</Badge> : null;
}

const columns: TableColumn<Student>[] = [
  {
    key: "fullName",
    header: "Student",
    sortable: true,
    strong: true,
    render: (student) => (
      <span style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
        <Avatar avatarPath={student.avatarPath} name={student.fullName} size="sm" />
        {student.fullName}
        <StudentBadges student={student} />
      </span>
    ),
  },
  { key: "phone", header: "Phone", sortable: true, render: (student) => student.phone ?? "—" },
  { key: "parentName", header: "Parent", sortable: true, render: (student) => student.parentName ?? "—" },
  { key: "parentPhone", header: "Parent phone", sortable: true, render: (student) => student.parentPhone ?? "—" },
];

/** On a phone, the numbers sit under the name: the parent's phone is what a tutor needs most. */
const narrowColumns: TableColumn<Student>[] = [
  {
    key: "fullName",
    header: "Student",
    sortable: true,
    strong: true,
    render: (student) => (
      <span style={{ display: "grid", gap: "var(--space-1)" }}>
        <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--space-2)" }}>
          <Avatar avatarPath={student.avatarPath} name={student.fullName} size="sm" />
          {student.fullName}
          <StudentBadges student={student} />
        </span>
        {student.phone && <span>Student: {student.phone}</span>}
        {student.parentPhone && (
          <span>
            Parent{student.parentName ? ` (${student.parentName})` : ""}: {student.parentPhone}
          </span>
        )}
      </span>
    ),
  },
];

export function StudentsPage({ initialStudentId }: { initialStudentId?: string } = {}) {
  const narrow = useNarrowScreen();
  const [students, setStudents] = useState<Student[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [sortSearch, setSortSearch] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("fullName");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  // null: dialog closed. "new": adding. A Student: editing that student.
  const [editing, setEditing] = useState<Student | "new" | null>(null);
  const [enrolling, setEnrolling] = useState<Student | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const dismissToast = useCallback(
    (id: string | number) => setToasts((current) => current.filter((t) => t.id !== id)),
    [],
  );
  const [statusFilter, setStatusFilter] = useState("ACTIVE");
  const [deleting, setDeleting] = useState<Student | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    listStudents()
      .then((data) => {
        setStudents(data);
        if (initialStudentId) {
          const student = data.find(s => s.id === initialStudentId);
          if (!student) setActionError("This student record is no longer available.");
          else if (new URLSearchParams(window.location.search).has("classId")) setEnrolling(student);
          else setEditing(student);
        }
        setStatus("ready");
      })
      .catch(() => setStatus("error"));
  }, [initialStudentId]);

  // The tutor may have sent a new invite there, which settles a correction request.
  function closeEnrollments() {
    setEnrolling(null);
    listStudents().then(setStudents).catch(() => undefined);
  }

  async function handleSave(input: StudentInput) {
    if (editing === "new") {
      const created = await createStudent(input);
      setStudents((current) => [...current, created]);
    } else if (editing) {
      const updated = await updateStudent(editing.id, input);
      setStudents((current) => current.map((s) => (s.id === updated.id ? updated : s)));
    }
    setToasts((current) => [
      ...current,
      { id: Date.now(), tone: "success", title: editing === "new" ? "Student added" : "Changes saved" },
    ]);
    setEditing(null);
  }

  const [protectedLesson, setProtectedLesson] = useState<BlockingLesson>();
  const [savingStatus, setSavingStatus] = useState<string>();
  const [blocked, setBlocked] = useState<{ student: Student; lessons: BlockingLesson[] }>();

  async function toggleArchived(student: Student) {
    if (savingStatus) return;
    setSavingStatus(student.id);
    setProtectedLesson(undefined);
    setActionError("");
    try {
      const updated = await setStudentStatus(student.id, student.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE");
      setStudents((current) => current.map((s) => (s.id === updated.id ? updated : s)));
      setToasts((current) => [
        ...current,
        { id: Date.now(), tone: "success", title: updated.status === "ARCHIVED" ? "Student archived" : "Student restored" },
      ]);
    } catch (error) {
      if (error instanceof ApiError && (error.code === "BOOKING_CONFLICT" || error.code === "PRIVATE_LESSON_CONFLICT")) {
        setProtectedLesson(error.lessons?.[0]);
        setActionError(error.message);
      } else if (error instanceof ApiError && error.lessons?.length) setBlocked({ student, lessons: error.lessons });
      else setActionError(error instanceof Error ? error.message : "Could not update the student.");
    } finally {
      setSavingStatus(undefined);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setDeleteError("");
    try {
      await deleteStudent(deleting.id);
      setStudents((current) => current.filter((s) => s.id !== deleting.id));
      setDeleting(null);
      setToasts((current) => [...current, { id: Date.now(), tone: "success", title: "Student deleted" }]);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Could not delete the student.");
    }
  }

  const rankByMatch = Boolean(query.trim()) && !sortSearch;
  const visible = fuzzySearch(
    students.filter(student => !statusFilter || student.status === statusFilter),
    query, student => [student.fullName, student.parentName], student => [student.phone, student.parentPhone],
  );
  if (!rankByMatch) visible.sort((a, b) => compareStudents(a, b, sortKey, sortDir));

  const corrections = students.filter(needsCorrection).sort(compareByGivenName);

  // Clicking the sorted column flips the order; another column starts ascending.
  function handleSort(key: string) {
    const next = key as SortKey;
    setSortSearch(true);
    if (!rankByMatch && next === sortKey) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else {
      setSortKey(next);
      setSortDir("asc");
    }
    setPage(1);
  }

  // Long lists are split into pages; a new search or filter starts again from page 1.
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const addButton = (
    <Button icon="plus" onClick={() => setEditing("new")}>
      Add student
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Students"
        description="Student and parent profiles."
        actions={status === "ready" ? addButton : undefined}
      />

      {status === "loading" && <p role="status">Loading students…</p>}

      {status === "error" && (
        <Banner tone="danger" title="Could not load students">
          Refresh the page to try again.
        </Banner>
      )}

      {status === "ready" && students.length === 0 && (
        <EmptyState
          title="No students yet"
          body="Add your first student to get started."
          action={addButton}
        />
      )}

      {status === "ready" && students.length > 0 && (
        <div style={{ display: "grid", gap: "var(--space-4)" }}>
          {corrections.length > 0 && (
            <Banner
              tone="warning"
              title={
                corrections.length === 1
                  ? "1 student asked for a correction"
                  : `${corrections.length} students asked for a correction`
              }
            >
              <ul className="correction-list">
                {corrections.map((student) => (
                  <li key={student.id} className="correction-list__item">
                    <span className="correction-list__note">
                      <strong>{student.fullName}</strong>: “{student.correctionNote}”
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={`Review ${student.fullName}'s request`}
                      onClick={() => setEnrolling(student)}
                    >
                      Review
                    </Button>
                  </li>
                ))}
              </ul>
            </Banner>
          )}
          <div className="student-filters">
            <TextField
              type="search"
              icon="search"
              label="Search students"
              className="student-filters__search"
              placeholder="Search by name or phone"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setSortSearch(false);
                setPage(1);
              }}
            />
            <Select label="Student status" value={statusFilter}
              onChange={e => { setStatusFilter(e.target.value); setPage(1); }} options={[
                { value: "ACTIVE", label: "Active" },
                { value: "ARCHIVED", label: "Archived" },
                { value: "", label: "All statuses" },
              ]} />
            <Button variant="secondary" onClick={() => {
              setStatusFilter("ACTIVE"); setPage(1);
            }}>Reset filters</Button>
          </div>
          {actionError && (
            <Banner tone="danger" title="Could not update the student">
              {actionError}
              {protectedLesson && <p>
                <a href={"/tutor/calendar?" + new URLSearchParams({
                  lessonId: protectedLesson.lessonId,
                  calendarDate: new Date(Date.parse(protectedLesson.startsAt) + 7 * 3600000).toISOString().slice(0, 10),
                })}>Review {protectedLesson.className} in Calendar</a>
              </p>}
            </Banner>
          )}
          <Table<Student>
            caption="Students"
            rowKey="id"
            columns={narrow ? narrowColumns : columns}
            rows={pageRows}
            sortKey={rankByMatch ? undefined : sortKey}
            sortDir={sortDir}
            onSort={handleSort}
            empty="No students match your search and filters."
            rowActions={(student) => (
              <span style={{ display: "inline-flex", gap: "var(--space-2)" }}>
                <Button variant="secondary" size="sm" onClick={() => setEnrolling(student)}>
                  Classes
                </Button>
                <Button variant="secondary" size="sm" aria-disabled={!!savingStatus} aria-busy={savingStatus === student.id} onClick={() => toggleArchived(student)}>
                  {savingStatus === student.id ? "Saving…" : student.status === "ACTIVE" ? "Archive" : "Restore"}
                </Button>
                {student.status === "ARCHIVED" && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setDeleteError("");
                      setDeleting(student);
                    }}
                  >
                    Delete
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  icon="edit"
                  aria-label={`Edit ${student.fullName}`}
                  onClick={() => setEditing(student)}
                />
              </span>
            )}
          />
          {pageCount > 1 && (
            <Pagination page={currentPage} pageCount={pageCount} onChange={setPage} aria-label="Students pages" />
          )}
        </div>
      )}

      {editing && (
        <StudentFormDialog
          student={editing === "new" ? null : editing}
          existing={students}
          onSave={handleSave}
          onClose={() => setEditing(null)}
        />
      )}

      {blocked && <ArchiveBlockedDialog {...blocked} onClose={() => setBlocked(undefined)} />}

      {deleting && (
        <Dialog
          open
          title={`Delete ${deleting.fullName}?`}
          description="This can't be undone. A student with classes, invitations or a linked account can only be archived."
          onClose={() => setDeleting(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleting(null)}>
                Cancel
              </Button>
              <Button variant="danger-solid" onClick={confirmDelete}>
                Delete
              </Button>
            </>
          }
        >
          {deleteError && (
            <Banner tone="danger" title="Could not delete">
              {deleteError}
            </Banner>
          )}
        </Dialog>
      )}

      {enrolling && (
        <EnrollmentsDialog student={enrolling} onClose={closeEnrollments} />
      )}

      <ToastRegion
        toasts={toasts}
        autoDismissMs={5000}
        onDismiss={dismissToast}
      />
    </>
  );
}
