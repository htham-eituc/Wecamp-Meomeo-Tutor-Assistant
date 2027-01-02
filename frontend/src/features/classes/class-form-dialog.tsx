import { expandSlots } from "../scheduling/schedule-model";
import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { ClassScheduleFields, type ScheduleChange } from "./class-schedule-fields";
import defaultCover from "../../assets/class-cover-default.webp";
import { Button } from "../../components/ui/button";
import { Dialog } from "../../components/ui/dialog";
import { Select } from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { TextField } from "../../components/ui/text-field";
import { deleteFile, getPublicUrl, uploadFile, getAcceptString, getMaxSizeMB } from "../../services/storage-service";
import {
  ALLOWED_POLICIES, CLASS_TYPE_LABELS, TUITION_POLICY_LABELS, createClass, updateClass,
  type ClassItem, type ClassType, type TuitionPolicy,
} from "../../services/class-service";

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

function formForClass(cls: ClassItem): FormState {
  return {
    name: cls.name, subject: cls.subject ?? "", description: cls.description ?? "",
    classType: cls.classType, tuitionPolicy: cls.tuitionPolicy,
    tuitionAmount: String(cls.pendingPrice?.amount ?? cls.tuitionAmount ?? ""),
    capacity: cls.capacity == null ? "" : String(cls.capacity),
    totalSessions: cls.totalSessions == null ? "" : String(cls.totalSessions),
    selfEnrollmentEnabled: cls.selfEnrollmentEnabled, coverImagePath: cls.coverImagePath,
    coverPreview: cls.coverImagePath ? getPublicUrl("class-covers", cls.coverImagePath) : null,
  };
}

export function ClassFormDialog({ editingClass, onClose, onSaved }: {
  editingClass: ClassItem | null;
  onClose: () => void;
  onSaved: (saved: ClassItem) => void;
}) {
  const [form, setForm] = useState(() => editingClass ? formForClass(editingClass) : INITIAL_FORM);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [schedule, setSchedule] = useState<ScheduleChange>();
  const availability = editingClass?.classType === "FLEXIBLE_PRIVATE" ? schedule : undefined;
  const scheduleRequest = useRef<{ key: string; id: string } | null>(null);
  const pendingCovers = useRef(new Set<string>());
  const coverGeneration = useRef(0);

  useEffect(() => () => {
    coverGeneration.current++;
    const paths = [...pendingCovers.current];
    pendingCovers.current.clear();
    void Promise.allSettled(paths.map((path) => deleteFile("class-covers", path)));
  }, []);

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
        capacity: ct === "FIXED_PRIVATE" ? "1" : isPrivate || wasPrivate ? "" : prev.capacity,
      };
    });
  }

  async function handleSubmit() {
    if (saving || uploadingCover) return;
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
    if (schedule && form.classType === "FLEXIBLE_PRIVATE") {
      const { error: issue } = expandSlots([schedule, ...(schedule.additionalSlots ?? [])]);
      if (issue) errors._form = issue;
    }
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
    const generation = coverGeneration.current;
    const submittedCover = form.coverImagePath;
    const isPendingCover = submittedCover && pendingCovers.current.delete(submittedCover);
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
      if (editingClass?.coverImagePath && editingClass.coverImagePath !== form.coverImagePath) {
        void deleteFile("class-covers", editingClass.coverImagePath).catch(() => {});
      }
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("meodesk-class-updates");
        channel.postMessage("refresh");
        channel.close();
      }
      if (generation === coverGeneration.current) onSaved(saved);
    } catch (err: unknown) {
      if (isPendingCover && submittedCover) {
        if (generation === coverGeneration.current) pendingCovers.current.add(submittedCover);
        else void deleteFile("class-covers", submittedCover).catch(() => {});
      }
      if (generation !== coverGeneration.current) return;
      const msg = err instanceof Error ? err.message : "Save failed.";
      setFormErrors({ _form: typeof msg === "string" ? msg : "Save failed." });
    } finally {
      setSaving(false);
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
  const allowedPolicies = ALLOWED_POLICIES[form.classType];
  const showCapacity = form.classType !== "FIXED_PRIVATE" && form.classType !== "FLEXIBLE_PRIVATE";
  const showTotalSessions = form.classType === "COURSE";

  return (
    <Dialog
      open
      title={isEditing ? "Edit class" : "New class"}
      size="md"
      onClose={() => { if (!saving) onClose(); }}
      footer={
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button loading={saving} disabled={uploadingCover} onClick={handleSubmit}>{isEditing ? "Save" : "Create"}</Button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
        {!availability && formErrors._form && <p style={{ color: "var(--danger)", font: "var(--text-body-sm)" }}>{formErrors._form}</p>}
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
              disabled={saving}
              onClick={() => coverInputRef.current?.click()}
            >
              {form.coverImagePath ? "Change cover" : "Upload cover"}
            </Button>
            {form.coverImagePath && (
              <Button variant="secondary" size="sm" icon="trash" disabled={saving || uploadingCover} onClick={handleCoverRemove}>Remove</Button>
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
        {editingClass?.status !== "COMPLETED" && editingClass?.status !== "ARCHIVED" && (
          <ClassScheduleFields key={editingClass?.id ?? form.classType} classId={editingClass?.id}
            classType={form.classType} totalSessions={Number(form.totalSessions)} onChange={next => {
              setSchedule(next);
              setFormErrors(prev => ({ ...prev, _form: "" }));
            }} />
        )}
        {availability && formErrors._form && (
          <p role="alert" style={{ color: "var(--danger)", font: "var(--text-body-sm)", whiteSpace: "pre-line" }}>{formErrors._form}</p>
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
  );
}
