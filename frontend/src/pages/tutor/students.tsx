import { useServerQuery, useServerAction, useInvalidate, useServerRead } from "../../hooks/use-server-query";
import { ApiError, type BlockingLesson } from "../../services/api";
import { ArchiveBlockedDialog } from "../../features/students/archive-blocked-dialog";
import { fuzzySearch } from "@wecamp/search";
import { useCallback, useState } from "react";

import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Dialog,
  Menu,
  Pagination,
  Select,
  Table,
  TextField,
  ToastRegion,
  type TableColumn,
  type ToastItem,
} from "../../components/ui";
import { EnrollmentsDialog } from "../../features/students/enrollments-dialog";
import { listEnrollments } from "../../features/students/enrollment-service";
import { invitationClassNames } from "../../features/students/invitation-classes";
import { InviteDialog } from "../../features/students/invite-dialog";
import { StudentAccountBadge } from "../../features/students/student-account-badge";
import { inviteActions } from "../../features/students/student-account";
import { StudentDetailsDrawer } from "../../features/students/student-details-drawer";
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

/** An archived student cannot be invited, so their request needs no action. */
const needsCorrection = (student: Student) => student.status === "ACTIVE" && Boolean(student.correctionNote);

const accountAccess = (student: Student) => student.linked ? "linked" : student.inviteState;

function ProfileStatus({ student }: { student: Student }) {
  return <Badge tone={student.status === "ACTIVE" ? "success" : "neutral"}>
    {student.status === "ACTIVE" ? "Active" : "Archived"}
  </Badge>;
}

export function StudentsPage({ initialStudentId }: { initialStudentId?: string } = {}) {
  const narrow = useNarrowScreen();
  const studentsQuery = useServerQuery(["students", "list"], listStudents);
  const students = studentsQuery.data ?? [];
  const setStudents = (update: (current: Student[]) => Student[]) => {
    if (!studentsQuery.data) { void invalidate(["students"]); return; }
    studentsQuery.setData(current => current && update(current));
  };
  const status = studentsQuery.data ? "ready" : studentsQuery.isError ? "error" : "loading";
  const invalidate = useInvalidate();
  const read = useServerRead();
  const mutate = useServerAction([["classes"], ["class-members"], ["enrollments"], ["invite-status"], ["calendar"], ["attendance"], ["dashboard"], ["search"], ["billing", "options"]]);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [sortSearch, setSortSearch] = useState(false);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  // null: dialog closed. "new": adding. A Student: editing that student.
  const [editing, setEditing] = useState<Student | "new" | null>(null);
  const [enrolling, setEnrolling] = useState<Student | null>(null);
  const [profile, setProfile] = useState<Student | null>(null);
  const [invite, setInvite] = useState<{ student: Student; classNames: string[] } | null>(null);
  // Set while fixing a student from the invitation, so the tutor returns to it afterwards.
  const [reviewing, setReviewing] = useState<string[] | null>(null);
  const [loadingInvite, setLoadingInvite] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState("");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const dismissToast = useCallback(
    (id: string | number) => setToasts((current) => current.filter((t) => t.id !== id)),
    [],
  );
  const [statusFilter, setStatusFilter] = useState("ACTIVE");
  const [accountFilter, setAccountFilter] = useState("");
  const [deleting, setDeleting] = useState<Student | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [actionError, setActionError] = useState("");

  const [openedInitial, setOpenedInitial] = useState<string>();
  if (initialStudentId && studentsQuery.data && openedInitial !== initialStudentId) {
    setOpenedInitial(initialStudentId);
    const student = studentsQuery.data.find(s => s.id === initialStudentId);
    if (!student) setActionError("This student record is no longer available.");
    else if (new URLSearchParams(window.location.search).has("classId")) setEnrolling(student);
    else setProfile(student);
  }

  // Enrollment changes can affect whether this student can be invited.
  function closeEnrollments() {
    setEnrolling(null);
  }

  async function openInvite(student: Student) {
    if (loadingInvite || student.status !== "ACTIVE" || student.linked || !student.canInvite) return;
    setLoadingInvite(student.id);
    setInviteError("");
    try {
      const classNames = invitationClassNames(await read(["enrollments", student.id], () => listEnrollments(student.id)));
      if (!classNames.length) {
        void invalidate(["students"]);
        setInviteError("Enroll the student in a class before inviting them.");
        return;
      }
      setInvite({ student, classNames });
    } catch (error) {
      setInviteError(error instanceof Error ? error.message : "Try again.");
    } finally {
      setLoadingInvite(null);
    }
  }

  async function handleSave(input: StudentInput) {
    if (editing === "new") {
      const created = await mutate(() => createStudent(input));
      setStudents((current = []) => [...current, created]);
    } else if (editing) {
      const updated = await mutate(() => updateStudent((editing as Student).id, input));
      setStudents((current = []) => current.map((s) => (s.id === updated.id ? updated : s)));
      if (reviewing) setInvite({ student: updated, classNames: reviewing });
    }
    setToasts((current) => [
      ...current,
      { id: Date.now(), tone: "success", title: editing === "new" ? "Student added" : "Changes saved" },
    ]);
    setEditing(null);
    setReviewing(null);
  }

  function closeEditor() {
    if (reviewing && editing && editing !== "new") setInvite({ student: editing, classNames: reviewing });
    setEditing(null);
    setReviewing(null);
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
      const updated = await mutate(() => setStudentStatus(student.id, student.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE"));
      setStudents((current = []) => current.map((s) => (s.id === updated.id ? updated : s)));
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
      await mutate(() => deleteStudent(deleting!.id));
      setStudents((current = []) => current.filter((s) => s.id !== deleting.id));
      setDeleting(null);
      setToasts((current) => [...current, { id: Date.now(), tone: "success", title: "Student deleted" }]);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Could not delete the student.");
    }
  }

  const rankByMatch = Boolean(query.trim()) && !sortSearch;
  const visible = fuzzySearch(
    students.filter(student => (!statusFilter || student.status === statusFilter) &&
      (!accountFilter || accountAccess(student) === accountFilter)),
    query, student => [student.fullName, student.parentName], student => [student.phone, student.parentPhone],
  );
  if (!rankByMatch) visible.sort((a, b) => sortDir === "asc" ? compareByGivenName(a, b) : compareByGivenName(b, a));

  const corrections = students.filter(needsCorrection).sort(compareByGivenName);
  const columns: TableColumn<Student>[] = [{
    key: "fullName", header: "Student", sortable: true, strong: true,
    render: student => (
      <div className="student-directory__student">
        <div className="student-directory__identity">
          <Avatar avatarPath={student.avatarPath} name={student.fullName} size="sm" />
          <button type="button" className="student-profile-link" onClick={() => setProfile(student)}>{student.fullName}</button>
        </div>
        {narrow && (
          <>
            {student.phone && <span className="student-directory__phone">{student.phone}</span>}
            <div className="student-directory__badges"><ProfileStatus student={student} /><StudentAccountBadge {...student} /></div>
          </>
        )}
      </div>
    ),
  }];
  if (!narrow) columns.push(
    { key: "phone", header: "Phone", render: student => <span className="student-directory__phone">{student.phone ?? "—"}</span> },
    { key: "status", header: "Student status", render: student => <ProfileStatus student={student} /> },
    { key: "access", header: "Account access", render: student => <StudentAccountBadge {...student} /> },
  );

  function handleSort() {
    setSortSearch(true);
    setSortDir(!rankByMatch && sortDir === "asc" ? "desc" : "asc");
    setPage(1);
  }

  // Long lists are split into pages; a new search or filter starts again from page 1.
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const addButton = (
    <Button icon="plus" disabled={status === "loading"} onClick={() => setEditing("new")}>
      Add student
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Students"
        actions={status !== "error" ? addButton : undefined}
      />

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
                    aria-label={student.canInvite ? `Review ${student.fullName}'s request` : `Manage classes for ${student.fullName}`}
                    disabled={loadingInvite !== null}
                    onClick={() => student.canInvite ? void openInvite(student) : setEnrolling(student)}
                  >
                    {student.canInvite ? "Review" : "Manage classes"}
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
          <Select label="Account access" value={accountFilter}
            onChange={e => { setAccountFilter(e.target.value); setPage(1); }} options={[
              { value: "", label: "All account access" },
              { value: "linked", label: "Linked" },
              { value: "none", label: "Not linked" },
              { value: "pending", label: "Invite pending" },
              { value: "expired", label: "Invite expired" },
              { value: "correction-requested", label: "Correction requested" },
            ]} />
          <Button variant="secondary" onClick={() => {
            setStatusFilter("ACTIVE"); setAccountFilter(""); setPage(1);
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
        {inviteError && <Banner tone="danger" title="Could not open the invitation">{inviteError}</Banner>}
        <Table<Student>
          className="student-directory"
          caption="Students"
          rowKey="id"
          columns={columns}
          rows={status === "ready" ? pageRows : []}
          sortKey={rankByMatch ? undefined : "fullName"}
          sortDir={sortDir}
          onSort={handleSort}
          empty={status === "loading" ? <p role="status">Loading students…</p>
            : status === "error" ? <Banner tone="danger" title="Could not load students">Refresh the page to try again.</Banner>
            : students.length === 0 ? <EmptyState title="No students yet" body="Add your first student to get started." />
            : "No students match your search and filters."}
          rowActions={(student) => (
            <div className="student-directory__actions">
              {student.status === "ACTIVE" && !student.linked && student.canInvite && (
                <Button className="student-directory__invite" variant="secondary" size="sm"
                  disabled={loadingInvite !== null} aria-busy={loadingInvite === student.id}
                  aria-label={`${inviteActions[student.inviteState]} for ${student.fullName}`}
                  onClick={() => void openInvite(student)}>{inviteActions[student.inviteState]}</Button>
              )}
              <Button className="student-directory__manage" variant="secondary" size="sm" onClick={() => setEnrolling(student)}>
                Manage classes
              </Button>
              <Menu portal className="student-directory__menu" label={`Actions for ${student.fullName}`}
                items={[
                  {
                    label: savingStatus === student.id ? "Saving…" : student.status === "ACTIVE" ? "Archive" : "Restore",
                    tone: student.status === "ACTIVE" ? "danger" : undefined,
                    disabled: Boolean(savingStatus),
                    onSelect: () => void toggleArchived(student),
                  },
                  ...(student.status === "ARCHIVED" ? [{
                    label: "Delete", tone: "danger" as const, onSelect: () => {
                      setDeleteError("");
                      setDeleting(student);
                    },
                  }] : []),
                ]} />
            </div>
          )}
        />
        {pageCount > 1 && (
          <Pagination page={currentPage} pageCount={pageCount} onChange={setPage} aria-label="Students pages" />
        )}
      </div>

      {profile && <StudentDetailsDrawer student={profile} onClose={() => setProfile(null)}
        onEdit={() => { setProfile(null); setEditing(profile); }}
        onManageClasses={() => { setProfile(null); setEnrolling(profile); }} />}

      {invite && <InviteDialog student={invite.student} classNames={invite.classNames} copyOnly
        onEdit={() => { setReviewing(invite.classNames); setEditing(invite.student); setInvite(null); }}
        onClose={() => setInvite(null)} />}

      {editing && (
        <StudentFormDialog
          student={editing === "new" ? null : editing}
          existing={students}
          onSave={handleSave}
          onClose={closeEditor}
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
