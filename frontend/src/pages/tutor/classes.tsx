import { fuzzySearch } from "@wecamp/search";
import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";

import defaultCover from "../../assets/class-cover-default.webp";
import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import { Badge, type BadgeTone } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { ClassChatLink } from "../../features/messaging/class-chat-link";
import { ConfirmDialog, Dialog } from "../../components/ui/dialog";
import { Icon } from "../../components/ui/icon";
import { Menu } from "../../components/ui/menu";
import { Select } from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { TextField } from "../../components/ui/text-field";
import { DatePicker } from "../../components/ui/date-picker";
import { TimePicker } from "../../components/ui/time-picker";
import { Checkbox } from "../../components/ui/checkbox";
import { RadioGroup } from "../../components/ui/radio-group";
import { FieldRow } from "../../components/ui/field-row";
import { ClassCodeDialog } from "../../features/classes/class-code-dialog";
import { addDays, toISO } from "../../lib/date";
import { createClassSchedule, type ClassScheduleInput } from "../../services/scheduling-service";
import { formatVND } from "../../lib/format";
import { deleteFile, getImageSources, getPublicUrl, uploadFile, getAcceptString, getMaxSizeMB } from "../../services/storage-service";
import {
  ALLOWED_POLICIES,
  CLASS_TYPE_LABELS,
  TUITION_POLICY_LABELS,
  TUITION_POLICY_SHORT,
  createClass,
  fetchClasses,
  updateClass,
  archiveClass,
  type ClassItem,
  type ClassStatus,
  type ClassType,
  type TuitionPolicy,
} from "../../services/class-service";

const STATUS_BADGE: Record<ClassStatus, { tone: BadgeTone; label: string }> = {
  DRAFT: { tone: "neutral", label: "Draft" },
  PUBLISHED: { tone: "success", label: "Published" },
  COMPLETED: { tone: "accent", label: "Completed" },
  ARCHIVED: { tone: "warning", label: "Archived" },
};

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "All statuses" },
  { value: "DRAFT", label: "Draft" },
  { value: "PUBLISHED", label: "Published" },
  { value: "COMPLETED", label: "Completed" },
  { value: "ARCHIVED", label: "Archived" },
];

const TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "All types" },
  ...Object.entries(CLASS_TYPE_LABELS).map(([v, l]) => ({ value: v, label: l })),
];

const CLASS_TYPES: ClassType[] = ["FIXED_GROUP", "FIXED_PRIVATE", "FLEXIBLE_PRIVATE", "COURSE", "WORKSHOP"];
const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const RECURRING_TYPES: ClassType[] = ["FIXED_GROUP", "FIXED_PRIVATE", "COURSE"];
const SERIES_END_TYPES: ClassType[] = ["FIXED_GROUP", "FIXED_PRIVATE"];

type FormState = {
  name: string;
  subject: string;
  description: string;
  classType: ClassType;
  tuitionPolicy: TuitionPolicy;
  tuitionAmount: string;
  capacity: string;
  totalSessions: string;
  selfEnrollmentEnabled: boolean;
  scheduleEnabled: boolean;
  scheduleDate: string;
  scheduleStart: string;
  scheduleEnd: string;
  scheduleWeekdays: number[];
  scheduleEnding: "count" | "date";
  scheduleCount: string;
  scheduleUntil: string;
  coverImagePath: string | null;
  coverPreview: string | null;
};

function scheduleDefaults() {
  const now = new Date();
  return {
    scheduleDate: toISO(now),
    scheduleWeekdays: [(now.getDay() + 6) % 7],
    scheduleUntil: toISO(addDays(now, 28)),
  };
}

const INITIAL_FORM: FormState = {
  name: "",
  subject: "",
  description: "",
  classType: "FIXED_GROUP",
  tuitionPolicy: "FIXED_MONTHLY",
  tuitionAmount: "",
  capacity: "",
  totalSessions: "",
  selfEnrollmentEnabled: false,
  scheduleEnabled: false,
  scheduleStart: "16:00",
  scheduleEnd: "17:30",
  scheduleEnding: "count",
  scheduleCount: "8",
  ...scheduleDefaults(),
  coverImagePath: null,
  coverPreview: null,
};

/** Validates the create-dialog schedule fields; returns a message or null. */
function validateScheduleForm(form: FormState): string | null {
  if (!form.scheduleDate) return "Choose a date for the schedule.";
  if (!form.scheduleStart || !form.scheduleEnd || form.scheduleEnd <= form.scheduleStart) {
    return "End time must be later than start time.";
  }
  if (RECURRING_TYPES.includes(form.classType) && form.scheduleWeekdays.length === 0) {
    return "Choose at least one weekday.";
  }
  if (SERIES_END_TYPES.includes(form.classType) && form.scheduleEnding === "count") {
    const count = Number(form.scheduleCount);
    if (!Number.isInteger(count) || count < 1 || count > 104) return "Enter 1 to 104 lessons.";
  }
  if (SERIES_END_TYPES.includes(form.classType) && form.scheduleEnding === "date" && form.scheduleUntil < form.scheduleDate) {
    return "The end date can't be before the start date.";
  }
  return null;
}

/** Builds the scheduling payload for the chosen class type (weekdays are sent 1=Mon…7=Sun). */
function buildScheduleInput(form: FormState): ClassScheduleInput {
  const base = { date: form.scheduleDate, start: form.scheduleStart, end: form.scheduleEnd };
  if (form.classType === "WORKSHOP") return base;
  const weekdays = form.scheduleWeekdays.map((day) => day + 1);
  if (form.classType === "COURSE") return { ...base, weekdays, count: Number(form.totalSessions) };
  return { ...base, weekdays, ...(form.scheduleEnding === "date" ? { until: form.scheduleUntil } : { count: Number(form.scheduleCount) }) };
}

export function ClassesPage({ initialClassId }: { initialClassId?: string } = {}) {
  const [focusedId, setFocusedId] = useState(initialClassId);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterType, setFilterType] = useState("");

  const [showCreate, setShowCreate] = useState(false);
  const [editingClass, setEditingClass] = useState<ClassItem | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<ClassItem | null>(null);
  const [codeClassId, setCodeClassId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const pendingCovers = useRef(new Set<string>());
  const coverGeneration = useRef(0);

  function discardCovers() {
    const paths = [...pendingCovers.current];
    pendingCovers.current.clear();
    void Promise.allSettled(paths.map((path) => deleteFile("class-covers", path)));
  }

  useEffect(() => () => {
    coverGeneration.current++;
    const paths = [...pendingCovers.current];
    pendingCovers.current.clear();
    void Promise.allSettled(paths.map((path) => deleteFile("class-covers", path)));
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        setError("");
        const items = await fetchClasses();
        if (!cancelled) setClasses(items);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load classes.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  async function load() {
    try {
      setLoading(true);
      setError("");
      const items = await fetchClasses();
      setClasses(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load classes.");
    } finally {
      setLoading(false);
    }
  }

  const filtered = useMemo(() => {
    if (focusedId) return classes.filter(c => c.id === focusedId);
    let result = fuzzySearch(classes, search, c => [c.name, c.subject]);
    if (filterStatus) result = result.filter((c) => c.status === filterStatus);
    if (filterType) result = result.filter((c) => c.classType === filterType);
    return result;
  }, [classes, search, filterStatus, filterType, focusedId]);

  function openCreate() {
    setForm({ ...INITIAL_FORM, ...scheduleDefaults() });
    setFormErrors({});
    setShowCreate(true);
  }

  function openEdit(cls: ClassItem) {
    setForm({
      ...INITIAL_FORM,
      name: cls.name,
      subject: cls.subject ?? "",
      description: cls.description ?? "",
      classType: cls.classType,
      tuitionPolicy: cls.tuitionPolicy,
      tuitionAmount: String(cls.pendingPrice?.amount ?? cls.tuitionAmount ?? ""),
      capacity: cls.capacity != null ? String(cls.capacity) : "",
      totalSessions: cls.totalSessions != null ? String(cls.totalSessions) : "",
      selfEnrollmentEnabled: cls.selfEnrollmentEnabled,
      coverImagePath: cls.coverImagePath,
      coverPreview: cls.coverImagePath ? getPublicUrl("class-covers", cls.coverImagePath) : null,
    });
    setFormErrors({});
    setEditingClass(cls);
  }

  function closeForm() {
    coverGeneration.current++;
    discardCovers();
    setShowCreate(false);
    setEditingClass(null);
  }

  function handleClassTypeChange(ct: ClassType) {
    const policies = ALLOWED_POLICIES[ct];
    setForm((prev) => {
      const wasPrivate = prev.classType === "FIXED_PRIVATE" || prev.classType === "FLEXIBLE_PRIVATE";
      const isPrivate = ct === "FIXED_PRIVATE" || ct === "FLEXIBLE_PRIVATE";
      return {
        ...prev,
        classType: ct,
        tuitionPolicy: policies[0],
        capacity: isPrivate ? "1" : wasPrivate ? "" : prev.capacity,
      };
    });
  }

  async function handleSubmit() {
    const errors: Record<string, string> = {};
    if (!form.name.trim()) errors.name = "Name is required.";
    const amount = Number(form.tuitionAmount);
    const originalAmount = String(editingClass?.pendingPrice?.amount ?? editingClass?.tuitionAmount ?? "");
    const priceChanged = !editingClass || form.tuitionAmount !== originalAmount;
    if (priceChanged && (!Number.isSafeInteger(amount) || amount <= 0)) errors.tuitionAmount = "Enter a positive whole VND amount.";
    if (form.classType === "COURSE" && (!form.totalSessions || Number(form.totalSessions) <= 0)) {
      errors.totalSessions = "Required for a course.";
    }
    if (!editingClass && form.scheduleEnabled && form.classType !== "FLEXIBLE_PRIVATE" && !errors.totalSessions) {
      const scheduleError = validateScheduleForm(form);
      if (scheduleError) errors.schedule = scheduleError;
    }
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }
    const pending = editingClass?.pendingPrice;
    if (priceChanged && pending && !window.confirm(`Replace the price scheduled for ${pending.effectiveFrom}?`)) return;

    setSaving(true);
    setFormErrors({});
    try {
      if (editingClass) {
        const isPrivateEdit = editingClass.classType === "FIXED_PRIVATE" || editingClass.classType === "FLEXIBLE_PRIVATE";
        await updateClass(editingClass.id, {
          name: form.name.trim(),
          subject: form.subject.trim() || null,
          description: form.description.trim() || null,
          coverImagePath: form.coverImagePath,
          ...(priceChanged ? { tuitionAmount: amount, ...(pending ? { replacePendingPriceId: pending.id } : {}) } : {}),
          ...(isPrivateEdit ? {} : { capacity: form.capacity ? Number(form.capacity) : null }),
          selfEnrollmentEnabled: form.selfEnrollmentEnabled,
        });
      } else {
        const created = await createClass({
          name: form.name.trim(),
          subject: form.subject.trim() || undefined,
          description: form.description.trim() || undefined,
          coverImagePath: form.coverImagePath,
          classType: form.classType,
          tuitionPolicy: form.tuitionPolicy,
          tuitionAmount: amount,
          capacity: form.capacity ? Number(form.capacity) : null,
          totalSessions: form.totalSessions ? Number(form.totalSessions) : null,
          selfEnrollmentEnabled: form.selfEnrollmentEnabled,
        });
        if (form.scheduleEnabled && form.classType !== "FLEXIBLE_PRIVATE") {
          try {
            await createClassSchedule(created.id, buildScheduleInput(form), crypto.randomUUID());
          } catch (scheduleErr) {
            // The class is saved; only its schedule failed, so keep the class and point to the Calendar.
            if (form.coverImagePath) pendingCovers.current.delete(form.coverImagePath);
            closeForm();
            await load();
            setError(`"${created.name}" was created, but its schedule wasn't saved: ${scheduleErr instanceof Error ? scheduleErr.message : "Unknown error"}. Add it on the Calendar.`);
            return;
          }
        }
      }
      if (form.coverImagePath) pendingCovers.current.delete(form.coverImagePath);
      if (editingClass?.coverImagePath && editingClass.coverImagePath !== form.coverImagePath) {
        void deleteFile("class-covers", editingClass.coverImagePath).catch(() => {});
      }
      closeForm();
      await load();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Save failed.";
      setFormErrors({ _form: typeof msg === "string" ? msg : "Save failed." });
    } finally {
      setSaving(false);
    }
  }

  async function handlePublish(cls: ClassItem) {
    try {
      await updateClass(cls.id, { status: "PUBLISHED" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Publish failed.");
    }
  }

  async function handleUnpublish(cls: ClassItem) {
    try {
      await updateClass(cls.id, { status: "DRAFT" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unpublish failed.");
    }
  }

  async function handleRestore(cls: ClassItem) {
    try {
      await updateClass(cls.id, { status: "DRAFT" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Restore failed.");
    }
  }

  async function handleArchive() {
    if (!archiveTarget) return;
    try {
      await archiveClass(archiveTarget.id);
      setArchiveTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Archive failed.");
    }
  }

  const coverInputRef = useRef<HTMLInputElement>(null);
  const [uploadingCover, setUploadingCover] = useState(false);

  async function handleCoverUpload(file: File) {
    const generation = coverGeneration.current;
    setUploadingCover(true);
    setFormErrors((prev) => {
      if (!prev._form) return prev;
      const next = { ...prev };
      delete next._form;
      return next;
    });
    try {
      const { path, publicUrl } = await uploadFile("class-covers", file);
      if (generation !== coverGeneration.current) {
        void deleteFile("class-covers", path).catch(() => {});
        return;
      }
      pendingCovers.current.add(path);
      setForm((p) => ({ ...p, coverImagePath: path, coverPreview: publicUrl }));
    } catch (err) {
      setFormErrors((prev) => ({ ...prev, _form: err instanceof Error ? err.message : "Upload failed." }));
    } finally {
      setUploadingCover(false);
    }
  }

  function handleCoverImgError(e: SyntheticEvent<HTMLImageElement>) {
    if (e.currentTarget.dataset.fallbackApplied) return;
    e.currentTarget.dataset.fallbackApplied = "true";
    e.currentTarget.removeAttribute("srcset");
    e.currentTarget.src = defaultCover;
  }

  function handleCoverRemove() {
    setForm((p) => ({ ...p, coverImagePath: null, coverPreview: null }));
  }

  const isEditing = !!editingClass;
  const dialogOpen = showCreate || isEditing;
  const allowedPolicies = ALLOWED_POLICIES[form.classType];
  const showCapacity = form.classType !== "FIXED_PRIVATE" && form.classType !== "FLEXIBLE_PRIVATE";
  const showTotalSessions = form.classType === "COURSE";
  const showSchedule = !isEditing && form.classType !== "FLEXIBLE_PRIVATE";
  const scheduleToggleLabel = form.classType === "WORKSHOP" ? "Set the event date now"
    : form.classType === "COURSE" ? "Schedule the course now" : "Set a weekly schedule now";

  const codeClass = classes.find((c) => c.id === codeClassId);
  const canHaveCode = (cls: ClassItem) => cls.status === "DRAFT" || cls.status === "PUBLISHED";

  function cardMenu(cls: ClassItem) {
    const items = [
      { label: "Edit", icon: "edit" as const, onSelect: () => openEdit(cls), disabled: cls.status === "ARCHIVED" },
      ...(canHaveCode(cls)
        ? [{ label: "Class code", icon: "link" as const, onSelect: () => setCodeClassId(cls.id) }]
        : []),
      ...(cls.status === "DRAFT"
        ? [{ label: "Publish", icon: "check-circle" as const, onSelect: () => handlePublish(cls) }]
        : []),
      ...(cls.status === "PUBLISHED"
        ? [{ label: "Unpublish", icon: "x-circle" as const, onSelect: () => handleUnpublish(cls) }]
        : []),
      ...(cls.status === "PUBLISHED" || cls.status === "COMPLETED"
        ? [{ divider: true }, { label: "Archive", icon: "archive" as const, tone: "danger" as const, onSelect: () => setArchiveTarget(cls) }]
        : []),
      ...(cls.status === "ARCHIVED"
        ? [{ label: "Restore as draft", icon: "repeat" as const, onSelect: () => handleRestore(cls) }]
        : []),
    ];
    return <Menu items={items} />;
  }

  return (
    <>
      <PageHeader
        title="Classes"
        description="Create classes and set their fee rules."
        actions={<Button icon="plus" onClick={openCreate}>New class</Button>}
      />

      {error && (
        <Card tone="sunken" padding="sm" className="mb-4">
          <p style={{ color: "var(--danger)" }}>{error}</p>
        </Card>
      )}

      {!loading && focusedId && (
        <Button variant="secondary" onClick={() => setFocusedId(undefined)}>Show all classes</Button>
      )}
      {!loading && !focusedId && classes.length > 0 && (
        <div className="classes-toolbar">
          <TextField
            label=""
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or subject…"
            icon="search"
            className="classes-toolbar__search"
          />
          <Select
            label=""
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            options={STATUS_OPTIONS}
            className="classes-toolbar__filter"
          />
          <Select
            label=""
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            options={TYPE_OPTIONS}
            className="classes-toolbar__filter"
          />
        </div>
      )}

      {loading ? (
        <Card padding="lg"><p>Loading…</p></Card>
      ) : classes.length === 0 ? (
        <EmptyState
          title="No classes yet"
          body="Create your first class to start managing tuition and schedules."
          action={<Button icon="plus" onClick={openCreate}>New class</Button>}
        />
      ) : filtered.length === 0 ? (
        <Card padding="lg" tone="sunken">
          <p style={{ textAlign: "center", color: "var(--ink-muted)" }}>No classes match your filters.</p>
        </Card>
      ) : (
        <div className="classes-grid">
          {filtered.map((cls) => {
            const badge = STATUS_BADGE[cls.status];
            const isPrivate = cls.classType === "FIXED_PRIVATE" || cls.classType === "FLEXIBLE_PRIVATE";
            const capacity = cls.capacity != null ? String(cls.capacity) : isPrivate ? "1" : "∞";
            return (
              <Card key={cls.id} padding="none" className="class-card">
                <div className="class-card__cover">
                  <img
                    {...(cls.coverImagePath ? getImageSources("class-covers", cls.coverImagePath) : { src: defaultCover })}
                    sizes="(max-width: 640px) 100vw, 640px"
                    alt=""
                    className="class-card__cover-img"
                    loading="lazy"
                    decoding="async"
                    onError={handleCoverImgError}
                  />
                  <div className="class-card__status">
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                  </div>
                  <div className="class-card__chat"><ClassChatLink classId={cls.id} iconOnly /></div>
                </div>
                <div className="class-card__header">
                  <span className="class-card__type-tag">{CLASS_TYPE_LABELS[cls.classType]}</span>
                  <div className="class-card__menu">{cardMenu(cls)}</div>
                </div>
                <div
                  className="class-card__body"
                  onClick={() => cls.status !== "ARCHIVED" && openEdit(cls)}
                  role={cls.status !== "ARCHIVED" ? "button" : undefined}
                  tabIndex={cls.status !== "ARCHIVED" ? 0 : undefined}
                  onKeyDown={(e) => {
                    if (cls.status !== "ARCHIVED" && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      openEdit(cls);
                    }
                  }}
                >
                  <h3 className="class-card__name">{cls.name}</h3>
                  {cls.subject && <span className="class-card__subject-tag">{cls.subject}</span>}
                  {cls.description && <p className="class-card__desc">{cls.description}</p>}
                </div>
                <div className="class-card__footer">
                  <div className="class-card__meta">
                    <span className="class-card__stat">
                      <Icon name="wallet" size={14} />
                      {cls.tuitionAmount === null ? "Price not set" : formatVND(cls.tuitionAmount)}
                      <span className="class-card__policy">{TUITION_POLICY_SHORT[cls.tuitionPolicy]}</span>
                    </span>
                    <span className="class-card__stat">
                      <Icon name="users" size={14} />
                      {cls.enrollmentCount} / {capacity}
                    </span>
                  </div>
                  {cls.selfEnrollmentEnabled &&
                    (canHaveCode(cls) ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="link"
                        className="class-card__code"
                        aria-label={`Class code for ${cls.name}${cls.publicCode ? `: ${cls.publicCode}` : ""}`}
                        onClick={() => setCodeClassId(cls.id)}
                      >
                        {cls.publicCode ? `Code: ${cls.publicCode}` : "Get code"}
                      </Button>
                    ) : (
                      <span className="class-card__enroll-tag">
                        <Icon name="link" size={12} />
                        Open
                      </span>
                    ))}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog
        open={dialogOpen}
        title={isEditing ? "Edit class" : "New class"}
        size="md"
        onClose={closeForm}
        footer={
          <>
            <Button variant="secondary" onClick={closeForm}>Cancel</Button>
            <Button loading={saving} disabled={uploadingCover} onClick={handleSubmit}>{isEditing ? "Save" : "Create"}</Button>
          </>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
          {formErrors._form && <p style={{ color: "var(--danger)", font: "var(--text-body-sm)" }}>{formErrors._form}</p>}
          <div className="cover-upload">
            <img
              src={form.coverPreview ?? defaultCover}
              alt="Cover preview"
              className="cover-upload__preview"
              onError={handleCoverImgError}
            />
            <div className="cover-upload__actions">
              <input
                ref={coverInputRef}
                type="file"
                accept={getAcceptString("class-covers")}
                className="pw-visually-hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleCoverUpload(file);
                  e.target.value = "";
                }}
              />
              <Button
                variant="secondary"
                size="sm"
                icon="upload"
                loading={uploadingCover}
                onClick={() => coverInputRef.current?.click()}
              >
                {form.coverImagePath ? "Change cover" : "Upload cover"}
              </Button>
              {form.coverImagePath && (
                <Button variant="secondary" size="sm" icon="trash" onClick={handleCoverRemove}>Remove</Button>
              )}
              <span style={{ font: "var(--text-caption)", color: "var(--ink-muted)" }}>
                Max {getMaxSizeMB("class-covers")} MB
              </span>
            </div>
          </div>
          <TextField
            label="Class name"
            value={form.name}
            error={formErrors.name}
            onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
            placeholder="e.g. IELTS Speaking Group A"
          />
          <TextField
            label="Subject (optional)"
            value={form.subject}
            onChange={(e) => setForm((p) => ({ ...p, subject: e.target.value }))}
            placeholder="e.g. IELTS, Math, Piano"
          />
          <TextField
            label="Description (optional)"
            value={form.description}
            onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
            placeholder="A short description of the class"
            multiline
          />
          {!isEditing && (
            <Select
              label="Class type"
              value={form.classType}
              onChange={(e) => handleClassTypeChange(e.target.value as ClassType)}
              options={CLASS_TYPES.map((ct) => ({ value: ct, label: CLASS_TYPE_LABELS[ct] }))}
            />
          )}
          {!isEditing && (
            <Select
              label="Tuition policy"
              value={form.tuitionPolicy}
              onChange={(e) => setForm((p) => ({ ...p, tuitionPolicy: e.target.value as TuitionPolicy }))}
              options={allowedPolicies.map((p) => ({ value: p, label: TUITION_POLICY_LABELS[p] }))}
            />
          )}
          <TextField
            label="Tuition amount (₫)"
            type="number"
            value={form.tuitionAmount}
            error={formErrors.tuitionAmount}
            onChange={(e) => setForm((p) => ({ ...p, tuitionAmount: e.target.value }))}
            placeholder="e.g. 500000"
            hint={editingClass?.pendingPrice
              ? `Scheduled price effective ${editingClass.pendingPrice.effectiveFrom}.`
              : editingClass ? (form.tuitionPolicy === "FIXED_MONTHLY" ? "A new price starts on the first day of next month." : "A new price starts tomorrow.") : undefined}
          />
          {showCapacity && (
            <TextField
              label="Capacity (optional)"
              type="number"
              value={form.capacity}
              onChange={(e) => setForm((p) => ({ ...p, capacity: e.target.value }))}
              placeholder="Leave empty for unlimited"
              disabled={isEditing && (editingClass?.classType === "FIXED_PRIVATE" || editingClass?.classType === "FLEXIBLE_PRIVATE")}
            />
          )}
          {showTotalSessions && !isEditing && (
            <TextField
              label="Total sessions"
              type="number"
              value={form.totalSessions}
              error={formErrors.totalSessions}
              onChange={(e) => setForm((p) => ({ ...p, totalSessions: e.target.value }))}
              placeholder="Number of sessions in the course"
            />
          )}
          <div style={{ borderTop: "1px solid var(--line)", paddingTop: "var(--space-4)" }}>
            <Switch
              label="Allow self-enrollment"
              hint="Students can join this class using its class code."
              checked={form.selfEnrollmentEnabled}
              onChange={(e) => setForm((p) => ({ ...p, selfEnrollmentEnabled: e.target.checked }))}
            />
          </div>
          {!isEditing && form.classType === "FLEXIBLE_PRIVATE" && (
            <div style={{ borderTop: "1px solid var(--line)", paddingTop: "var(--space-4)" }}>
              <p style={{ font: "var(--text-body-sm)", color: "var(--ink-muted)" }}>
                Flexible private classes open availability slots that students book on the Calendar. You can add them any time.
              </p>
            </div>
          )}
          {showSchedule && (
            <div style={{ borderTop: "1px solid var(--line)", paddingTop: "var(--space-4)", display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
              <Switch
                label={scheduleToggleLabel}
                hint="Optional — you can also set this later on the Calendar."
                checked={form.scheduleEnabled}
                onChange={(e) => setForm((p) => ({ ...p, scheduleEnabled: e.target.checked }))}
              />
              {form.scheduleEnabled && (
                <>
                  <DatePicker
                    label={form.classType === "WORKSHOP" ? "Event date" : "Start date"}
                    value={form.scheduleDate}
                    onChange={(value) => setForm((p) => ({ ...p, scheduleDate: value }))}
                  />
                  <FieldRow>
                    <TimePicker label="Start time" value={form.scheduleStart} onChange={(value) => setForm((p) => ({ ...p, scheduleStart: value }))} />
                    <TimePicker label="End time" value={form.scheduleEnd} onChange={(value) => setForm((p) => ({ ...p, scheduleEnd: value }))} />
                  </FieldRow>
                  {RECURRING_TYPES.includes(form.classType) && (
                    <fieldset className="pw-fieldset">
                      <legend className="pw-visually-hidden">Repeat on</legend>
                      <div className="pw-radios">
                        <span className="pw-label" aria-hidden="true">Repeat on</span>
                        <div className="pw-radios pw-radios--inline">
                          {WEEKDAY_LABELS.map((day, index) => (
                            <Checkbox
                              key={day}
                              label={day}
                              checked={form.scheduleWeekdays.includes(index)}
                              onChange={(e) =>
                                setForm((p) => ({
                                  ...p,
                                  scheduleWeekdays: e.target.checked
                                    ? [...p.scheduleWeekdays, index]
                                    : p.scheduleWeekdays.filter((value) => value !== index),
                                }))
                              }
                            />
                          ))}
                        </div>
                      </div>
                    </fieldset>
                  )}
                  {form.classType === "COURSE" && (
                    <TextField
                      label="Number of sessions"
                      type="number"
                      value={form.totalSessions || "0"}
                      disabled
                      hint="Fixed by the course's total sessions above."
                    />
                  )}
                  {SERIES_END_TYPES.includes(form.classType) && (
                    <FieldRow className="pw-field-row--compact-end">
                      <RadioGroup
                        legend="Series ends"
                        value={form.scheduleEnding}
                        onChange={(value) => setForm((p) => ({ ...p, scheduleEnding: value as "count" | "date" }))}
                        options={[
                          { value: "count", label: "After a number of lessons" },
                          { value: "date", label: "On a date" },
                        ]}
                      />
                      {form.scheduleEnding === "count" ? (
                        <TextField
                          label="Number of lessons"
                          type="number"
                          min={1}
                          max={104}
                          value={form.scheduleCount}
                          onChange={(e) => setForm((p) => ({ ...p, scheduleCount: e.target.value }))}
                        />
                      ) : (
                        <DatePicker
                          label="End date"
                          min={form.scheduleDate}
                          value={form.scheduleUntil}
                          onChange={(value) => setForm((p) => ({ ...p, scheduleUntil: value }))}
                        />
                      )}
                    </FieldRow>
                  )}
                  {form.classType === "WORKSHOP" && (
                    <p style={{ font: "var(--text-body-sm)", color: "var(--ink-muted)" }}>A workshop is a single event.</p>
                  )}
                  {formErrors.schedule && (
                    <p style={{ color: "var(--danger)", font: "var(--text-body-sm)" }}>{formErrors.schedule}</p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </Dialog>

      {codeClass && (
        <ClassCodeDialog
          cls={codeClass}
          onChange={(updated) =>
            setClasses((current) =>
              // These responses carry no enrollment count, so the known one is kept.
              current.map((c) => (c.id === updated.id ? { ...updated, enrollmentCount: c.enrollmentCount } : c)),
            )
          }
          onClose={() => setCodeClassId(null)}
        />
      )}

      <ConfirmDialog
        open={!!archiveTarget}
        title="Archive class"
        body={`Archive "${archiveTarget?.name}"? Archived classes cannot be edited, but you can restore one as a draft later.`}
        confirmLabel="Archive"
        tone="danger"
        onConfirm={handleArchive}
        onCancel={() => setArchiveTarget(null)}
      />
    </>
  );
}
