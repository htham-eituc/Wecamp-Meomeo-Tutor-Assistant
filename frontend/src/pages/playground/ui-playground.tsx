import { useState, type ReactNode } from "react";

import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DatePicker,
  Dialog,
  FeeBreakdown,
  FileRow,
  FileUpload,
  Menu,
  MonthGrid,
  Pagination,
  RadioGroup,
  SegmentedControl,
  Select,
  SessionBlock,
  SlotPicker,
  StatCard,
  StatusBadge,
  Switch,
  Table,
  Tabs,
  TextField,
  TimePicker,
  Toast,
  ToastRegion,
  WeekGrid,
  type CalendarSession,
  type StatusName,
  type ToastItem,
} from "../../components/ui";
import { formatVND } from "../../lib/format";

type StudentRow = { id: number; name: string; className: string; balance: number };

const STUDENTS: StudentRow[] = [
  { id: 1, name: "An Nguyen", className: "Math 9", balance: 300000 },
  { id: 2, name: "Binh Tran", className: "English 7", balance: 0 },
  { id: 3, name: "Chi Le", className: "Math 9", balance: 150000 },
];

const STATUSES: StatusName[] = [
  "scheduled", "present", "absent", "no-show", "makeup", "paid", "partial",
  "unpaid", "cancelled", "pending", "approved", "declined", "inactive",
];

const SESSIONS: CalendarSession[] = [
  { id: "1", date: "2026-12-14", start: "16:00", end: "17:00", student: "An Nguyen", subject: "Math 9", status: "present" },
  { id: "2", date: "2026-12-15", start: "16:00", end: "17:30", student: "Binh Tran", subject: "English 7", status: "scheduled" },
  { id: "3", date: "2026-12-15", start: "17:00", end: "18:00", student: "Chi Le", subject: "Math 9", status: "scheduled" },
  { id: "4", date: "2026-12-16", start: "09:00", end: "10:00", student: "Dung Pham", status: "makeup" },
  { id: "5", date: "2026-12-17", start: "18:00", end: "19:00", student: "An Nguyen", status: "absent" },
  { id: "6", date: "2026-12-18", start: "15:00", end: "16:30", student: "Binh Tran", status: "pending" },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={{ marginBottom: "var(--space-8)" }}>
      <h2 className="heading" style={{ marginBottom: "var(--space-4)" }}>
        {title}
      </h2>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-4)", alignItems: "flex-start" }}>
        {children}
      </div>
    </section>
  );
}

export function UiPlaygroundPage() {
  const [segment, setSegment] = useState("present");
  const [tab, setTab] = useState("students");
  const [radio, setRadio] = useState("week");
  const [page, setPage] = useState(1);
  const [date, setDate] = useState("2026-12-15");
  const [time, setTime] = useState("16:00");
  const [slot, setSlot] = useState("mon-16");
  const [selectedSession, setSelectedSession] = useState("2");
  const [selectedDay, setSelectedDay] = useState("2026-12-15");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([
    { id: 1, tone: "success", title: "Invitation sent", body: "An Nguyen will get an email." },
  ]);

  return (
    <>
      <PageHeader
        title="UI playground"
        description="Preview of the shared components from the MeoDesk v3 design system."
      />

      <Section title="Buttons">
        <Button>Add student</Button>
        <Button variant="secondary">Export PDF</Button>
        <Button variant="ghost">Cancel</Button>
        <Button variant="danger">Archive</Button>
        <Button variant="danger-solid">Delete</Button>
        <Button icon="plus">With icon</Button>
        <Button loading>Saving</Button>
        <Button disabled>Disabled</Button>
        <Button size="sm">Small</Button>
        <Button size="lg">Large</Button>
        <Button variant="ghost" iconOnly icon="bell" aria-label="Notifications" />
      </Section>

      <Section title="Form controls">
        <TextField label="Student name" hint="First and last name" icon="search" />
        <TextField label="Amount" error="Enter an amount in dong, e.g. 300000." />
        <TextField label="Notes" multiline />
        <Select
          label="Class"
          options={[
            { value: "math", label: "Math 9" },
            { value: "english", label: "English 7" },
          ]}
        />
        <Checkbox label="Remember me" hint="On this device" />
        <Switch label="Send reminders" />
        <RadioGroup
          legend="View"
          value={radio}
          onChange={setRadio}
          options={[
            { value: "week", label: "Week" },
            { value: "month", label: "Month" },
          ]}
        />
        <SegmentedControl
          aria-label="Attendance"
          value={segment}
          onChange={setSegment}
          options={[
            { value: "present", label: "Present", icon: "check", tone: "success" },
            { value: "absent", label: "Absent", icon: "x", tone: "danger" },
          ]}
        />
      </Section>

      <Section title="Status and badges">
        {STATUSES.map((status) => (
          <StatusBadge key={status} status={status} />
        ))}
        <Badge tone="accent">Accent</Badge>
        <Badge>Neutral</Badge>
        <Avatar name="An Nguyen" />
      </Section>

      <Section title="Cards">
        <StatCard label="Unpaid tuition" value={formatVND(1250000)} hint="5 students" icon="wallet" />
        <StatCard label="Sessions today" value="4" icon="calendar" />
        <Card>Plain card</Card>
      </Section>

      <Section title="Navigation">
        <Tabs
          aria-label="Profile sections"
          activeId={tab}
          onChange={setTab}
          tabs={[
            { id: "students", label: "Students", count: 3 },
            { id: "classes", label: "Classes" },
          ]}
        />
        <Pagination page={page} pageCount={8} onChange={setPage} />
        <Menu
          items={[
            { label: "Edit", icon: "edit" },
            { divider: true },
            { label: "Delete", icon: "trash", tone: "danger" },
          ]}
        />
      </Section>

      <Section title="Table">
        <div style={{ width: "100%" }}>
          <Table<StudentRow>
            caption="Students"
            rowKey="id"
            rows={STUDENTS}
            columns={[
              { key: "name", header: "Student", strong: true },
              { key: "className", header: "Class" },
              {
                key: "balance",
                header: "Balance due",
                align: "right",
                render: (row) => formatVND(row.balance),
              },
            ]}
            rowActions={() => <Menu items={[{ label: "View" }]} />}
          />
        </div>
      </Section>

      <Section title="Feedback">
        <div style={{ display: "grid", gap: "var(--space-3)", width: "100%" }}>
          <Banner tone="info" title="Heads up">Rates are frozen per session.</Banner>
          <Banner tone="warning" title="Sessions overlap">Mon 16:00 clashes with Math 9.</Banner>
          <Banner tone="danger" title="Could not save">Check your connection and try again.</Banner>
          <Banner tone="success">Payment recorded.</Banner>
        </div>
        <Toast tone="success" title="Saved">Changes saved.</Toast>
        <Button variant="secondary" onClick={() => setToasts((t) => [...t, { id: Date.now(), tone: "info", title: "New toast" }])}>
          Add toast
        </Button>
        <ToastRegion
          inline
          toasts={toasts}
          onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))}
        />
      </Section>

      <Section title="Dialogs">
        <Button variant="secondary" onClick={() => setDialogOpen(true)}>Open dialog</Button>
        <Button variant="danger" onClick={() => setConfirmOpen(true)}>Open confirm</Button>
        <Dialog
          open={dialogOpen}
          title="Add student"
          description="Enter the student's details."
          onClose={() => setDialogOpen(false)}
          footer={<Button onClick={() => setDialogOpen(false)}>Save</Button>}
        >
          <TextField label="Student name" />
        </Dialog>
        <ConfirmDialog
          open={confirmOpen}
          tone="danger"
          title="Archive this student?"
          body="They will no longer appear in the schedule."
          confirmLabel="Archive"
          onConfirm={() => setConfirmOpen(false)}
          onCancel={() => setConfirmOpen(false)}
        />
      </Section>

      <Section title="Date and time">
        <DatePicker label="Session date" value={date} onChange={setDate} today="2026-12-15" />
        <TimePicker label="Start time" value={time} onChange={setTime} />
      </Section>

      <Section title="Schedule">
        <SessionBlock student="An Nguyen" time="16:00 – 17:00" status="scheduled" subject="Math 9" />
        <SessionBlock student="An Nguyen" time="16:00 – 17:00" status="present" />
        <SessionBlock student="An Nguyen" time="16:00 – 17:00" status="absent" />
        <SessionBlock student="An Nguyen" time="16:00 – 17:00" status="makeup" />
        <SessionBlock student="An Nguyen" time="16:00 – 17:00" status="cancelled" />
        <SessionBlock student="An Nguyen" time="16:00 – 17:00" status="pending" />
        <div style={{ width: "100%" }}>
          <WeekGrid
            weekStart="2026-12-14"
            today="2026-12-15"
            startHour={8}
            endHour={20}
            sessions={SESSIONS}
            selectedId={selectedSession}
            onSelect={(session) => setSelectedSession(session.id)}
          />
        </div>
        <div style={{ width: "100%" }}>
          <MonthGrid
            year={2026}
            month={11}
            today="2026-12-15"
            sessions={SESSIONS}
            selectedDate={selectedDay}
            onSelectDay={setSelectedDay}
          />
        </div>
      </Section>

      <Section title="Fees">
        <div style={{ width: "100%", maxWidth: 640 }}>
          <FeeBreakdown
            student="An Nguyen"
            month="12/2026"
            paid={300000}
            rows={[
              { date: "02/12", label: "Math 9", rate: 300000 },
              { date: "09/12", label: "Math 9", rate: 300000, kind: "absent", counted: false },
              { date: "11/12", label: "Math 9", rate: 300000, kind: "makeup" },
              { date: "16/12", label: "Math 9", rate: 350000 },
            ]}
          />
        </div>
      </Section>

      <Section title="Files and booking">
        <FileUpload hint="PDF, Word or images up to 10 MB" />
        <div style={{ width: "100%", maxWidth: 560 }}>
          <FileRow name="Math 9 - worksheet 3.pdf" type="PDF" size="1.2 MB" sharedWith="Shared with 4 students" />
        </div>
        <SlotPicker
          legend="Pick a time"
          value={slot}
          onChange={setSlot}
          days={[
            { label: "Mon 14/12", slots: [{ id: "mon-16", time: "16:00" }, { id: "mon-17", time: "17:00", disabled: true }] },
            { label: "Tue 15/12", slots: [] },
          ]}
        />
      </Section>

      <Section title="Empty state">
        <EmptyState
          title="No students yet"
          body="Add your first student to get started."
          action={<Button icon="plus">Add student</Button>}
        />
      </Section>
    </>
  );
}
