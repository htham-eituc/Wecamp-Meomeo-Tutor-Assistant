import { ClassScheduleFields, type ScheduleChange } from "../../features/classes/class-schedule-fields";
import { fuzzySearch } from "@wecamp/search";
import { ClassListContext, createClassList } from "../../features/classes/class-list";
import { useContext, useSyncExternalStore, useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";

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
import { ClassCodeDialog } from "../../features/classes/class-code-dialog";
import { formatVND } from "../../lib/format";
import { deleteFile, getImageSources, getPublicUrl, uploadFile, getAcceptString, getMaxSizeMB } from "../../services/storage-service";
import {
  ALLOWED_POLICIES,
  CLASS_TYPE_LABELS,
  TUITION_POLICY_LABELS,
  TUITION_POLICY_SHORT,
  createClass,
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

const priceDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

function priceChangeHint(cls: ClassItem, amount: string): string {
  const date = cls.nextPriceEffectiveFrom ?? cls.pendingPrice?.effectiveFrom;
  const timing = date ? `New price takes effect on ${priceDate.format(new Date(date))} (Vietnam time).` : "";
  const history = cls.tuitionPolicy === "FIXED_MONTHLY"
    ? "Earlier billing months keep their existing price."
    : cls.tuitionPolicy === "FIXED_COURSE_FEE" || cls.tuitionPolicy === "ONE_TIME_WORKSHOP_FEE"
      ? "Existing enrollments keep their frozen fee."
      : "Lessons that already have a frozen rate keep that rate.";
  const pending = cls.pendingPrice;
  const pendingHint = pending && amount === String(pending.amount)
    ? `A price is already scheduled for ${priceDate.format(new Date(pending.effectiveFrom))}. Editing it replaces that price.`
    : "";
  return [pendingHint, timing, history].filter(Boolean).join(" ");
}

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
  coverImagePath: string | null;
  coverPreview: string | null;
};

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
  coverImagePath: null,
  coverPreview: null,
};

const EMPTY_CLASSES: ClassItem[] = [];

export function ClassesPage({ initialClassId }: { initialClassId?: string } = {}) {
  const [focusedId, setFocusedId] = useState(initialClassId);
  const sharedList = useContext(ClassListContext);
  const [localList] = useState(createClassList);
  const list = sharedList ?? localList;
  const snapshot = useSyncExternalStore(list.subscribe, list.getSnapshot);
  const classes = snapshot.items ?? EMPTY_CLASSES;
  const loading = !snapshot.items && !snapshot.error;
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
  const [schedule, setSchedule] = useState<ScheduleChange>();
  const scheduleRequest = useRef<{ key: string; id: string } | null>(null);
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

  useEffect(() => { void list.refresh(); }, [list]);

  const filtered = useMemo(() => {
    if (focusedId) return classes.filter(c => c.id === focusedId);
    let result = fuzzySearch(classes, search, c => [c.name, c.subject]);
    if (filterStatus) result = result.filter((c) => c.status === filterStatus);
    if (filterType) result = result.filter((c) => c.classType === filterType);
    return result;
  }, [classes, search, filterStatus, filterType, focusedId]);

  function openCreate() {
    setForm(INITIAL_FORM);
    setFormErrors({});
    setShowCreate(true);
  }

  function openEdit(cls: ClassItem) {
    setForm({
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
    setSchedule(undefined);
    scheduleRequest.current = null;
    coverGeneration.current++;
    discardCovers();
    setShowCreate(false);
    setEditingClass(null);
  }

  function handleClassTypeChange(ct: ClassType) {
    setSchedule(undefined);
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
    setError("");
    const errors: Record<string, string> = {};
    if (!form.name.trim()) errors.name = "Name is required.";
    const amount = Number(form.tuitionAmount);
    const originalAmount = String(editingClass?.pendingPrice?.amount ?? editingClass?.tuitionAmount ?? "");
    const priceChanged = !editingClass || form.tuitionAmount !== originalAmount;
    if (priceChanged && (!Number.isSafeInteger(amount) || amount <= 0)) errors.tuitionAmount = "Enter a positive whole VND amount.";
    if (form.classType === "COURSE" && (!form.totalSessions || Number(form.totalSessions) <= 0)) {
      errors.totalSessions = "Required for a course.";
    }
    if (schedule && schedule.end <= schedule.start) errors._form = "End time must be after start time.";
    if (schedule?.weekdays?.length === 0) errors._form = "Select at least one weekday.";
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }
    const pending = editingClass?.pendingPrice;
    if (priceChanged && pending && !window.confirm(`Replace the price scheduled for ${priceDate.format(new Date(pending.effectiveFrom))}?`)) return;

    const key = JSON.stringify({ form, schedule, id: editingClass?.id });
    if (schedule && scheduleRequest.current?.key !== key) {
      scheduleRequest.current = { key, id: crypto.randomUUID() };
    }
    const timing = schedule ? { schedule: { ...schedule, requestId: scheduleRequest.current!.id } } : {};
    setSaving(true);
    setFormErrors({});
    try {
      let saved: ClassItem;
      if (editingClass) {
        const isPrivateEdit = editingClass.classType === "FIXED_PRIVATE" || editingClass.classType === "FLEXIBLE_PRIVATE";
        saved = await updateClass(editingClass.id, {
          ...timing,
          name: form.name.trim(),
          subject: form.subject.trim() || null,
          description: form.description.trim() || null,
          coverImagePath: form.coverImagePath,
          ...(priceChanged ? { tuitionAmount: amount, ...(pending ? { replacePendingPriceId: pending.id } : {}) } : {}),
          ...(isPrivateEdit ? {} : { capacity: form.capacity ? Number(form.capacity) : null }),
          selfEnrollmentEnabled: form.selfEnrollmentEnabled,
        });
      } else {
        saved = await createClass({
          ...timing,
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
      }
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("meodesk-class-updates");
        channel.postMessage("refresh");
        channel.close();
      }
      if (form.coverImagePath) pendingCovers.current.delete(form.coverImagePath);
      if (editingClass?.coverImagePath && editingClass.coverImagePath !== form.coverImagePath) {
        void deleteFile("class-covers", editingClass.coverImagePath).catch(() => {});
      }
      list.save(saved);
      closeForm();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Save failed.";
      setFormErrors({ _form: typeof msg === "string" ? msg : "Save failed." });
    } finally {
      setSaving(false);
    }
  }

  async function handlePublish(cls: ClassItem) {
    setError("");
    try {
      list.save(await updateClass(cls.id, { status: "PUBLISHED" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Publish failed.");
    }
  }

  async function handleUnpublish(cls: ClassItem) {
    setError("");
    try {
      list.save(await updateClass(cls.id, { status: "DRAFT" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unpublish failed.");
    }
  }

  async function handleRestore(cls: ClassItem) {
    setError("");
    try {
      list.save(await updateClass(cls.id, { status: "DRAFT" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Restore failed.");
    }
  }

  async function handleArchive() {
    setError("");
    if (!archiveTarget) return;
    try {
      list.save(await archiveClass(archiveTarget.id));
      setArchiveTarget(null);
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

      {(error || snapshot.error) && (
        <Card tone="sunken" padding="sm" className="mb-4">
          <p style={{ color: "var(--danger)" }}>{error || snapshot.error}</p>
          {snapshot.error && <Button variant="ghost" onClick={() => { setError(""); void list.refresh(); }}>Retry</Button>}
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
        onClose={() => { if (!saving) closeForm(); }}
        footer={
          <>
            {formErrors._form && <p role="alert" style={{ color: "var(--danger)", font: "var(--text-body-sm)", marginRight: "auto" }}>{formErrors._form}</p>}
            <Button variant="secondary" disabled={saving} onClick={closeForm}>Cancel</Button>
            <Button loading={saving} disabled={uploadingCover} onClick={handleSubmit}>{isEditing ? "Save" : "Create"}</Button>
          </>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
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
            label={form.tuitionPolicy === "PREPAID_PACKAGE" ? "Default package price (₫)" : "Tuition amount (₫)"}
            type="number"
            value={form.tuitionAmount}
            error={formErrors.tuitionAmount}
            onChange={(e) => setForm((p) => ({ ...p, tuitionAmount: e.target.value }))}
            placeholder="e.g. 500000"
            hint={editingClass ? priceChangeHint(editingClass, form.tuitionAmount) : undefined}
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
          {dialogOpen && editingClass?.status !== "COMPLETED" && editingClass?.status !== "ARCHIVED" && (
            <ClassScheduleFields key={editingClass?.id ?? form.classType} classId={editingClass?.id}
              classType={form.classType} totalSessions={Number(form.totalSessions)} onChange={setSchedule} />
          )}
          <div style={{ borderTop: "1px solid var(--line)", paddingTop: "var(--space-4)" }}>
            <Switch
              label="Allow self-enrollment"
              hint="Students can join this class using its class code."
              checked={form.selfEnrollmentEnabled}
              onChange={(e) => setForm((p) => ({ ...p, selfEnrollmentEnabled: e.target.checked }))}
            />
          </div>
        </div>
      </Dialog>

      {codeClass && (
        <ClassCodeDialog
          cls={codeClass}
          onChange={list.save}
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
