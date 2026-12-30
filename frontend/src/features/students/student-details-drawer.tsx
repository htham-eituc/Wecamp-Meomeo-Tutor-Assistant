import { Avatar, Badge, Button, Dialog } from "../../components/ui";
import type { Student } from "./student-service";

export function StudentDetailsDrawer({ student, onClose, onEdit, onManageClasses, busy, error }: {
  student: Student;
  onClose: () => void;
  onEdit: () => void;
  onManageClasses: () => void;
  busy?: boolean;
  error?: string;
}) {
  const contact = [
    ["Student phone", student.phone], ["Student email", student.email],
    ["Parent name", student.parentName], ["Parent phone", student.parentPhone], ["Parent email", student.parentEmail],
  ];
  return (
    <Dialog open variant="drawer" title="Student details" onClose={onClose}
      footer={<><Button variant="secondary" disabled={busy} onClick={onManageClasses}>Manage classes</Button>
        <Button loading={busy} onClick={onEdit}>Edit student</Button></>}>
      <div className="student-section">
        {error && <p role="alert">{error}</p>}
        <div className="student-class-head">
          <Avatar avatarPath={student.avatarPath} name={student.fullName} size="sm" />
          <strong>{student.fullName}</strong>
          <Badge tone={student.status === "ACTIVE" ? "success" : "neutral"}>{student.status === "ACTIVE" ? "Active" : "Archived"}</Badge>
          <Badge tone={student.linked ? "success" : "neutral"}>{student.linked ? "Account linked" : "Account not linked"}</Badge>
        </div>
        <section>
          <h3>Contact information</h3>
          <dl className="class-detail__facts">
            {contact.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}
          </dl>
        </section>
        <section>
          <h3>Notes</h3>
          <p className="class-detail__text">{student.notes || "No notes."}</p>
        </section>
      </div>
    </Dialog>
  );
}
