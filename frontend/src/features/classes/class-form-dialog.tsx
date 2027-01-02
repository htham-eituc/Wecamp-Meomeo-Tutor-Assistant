import { useServerAction } from "../../hooks/use-server-query";
import { useSaveClass } from "./class-list";
import { expandSlots } from "../scheduling/schedule-model";
import { useEffect, useId, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { ClassScheduleFields, type ScheduleChange } from "./class-schedule-fields";
import { CLASS_TYPE_GUIDANCE, TUITION_GUIDANCE } from "./class-form-guidance";
import defaultCover from "../../assets/class-cover-default.webp";
import { Button } from "../../components/ui/button";
import { Dialog } from "../../components/ui/dialog";
import { Icon, type IconName } from "../../components/ui/icon";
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

function ClassChoice({ label, value, options, hint, help, onChange }: {
  label: string; value: string; options: { value: string; label: string }[]; hint: string;
  help: ReactNode; onChange?: (value: string) => void;
}) {
  if (onChange) return <Select label={label} labelAction={help} value={value} options={options}
    hint={hint} onChange={(event) => onChange(event.target.value)} />;

  return <div className="pw-field">
    <div className="pw-field__label-row"><span className="pw-label">{label}</span>{help}</div>
    <strong>{options.find((option) => option.value === value)?.label}</strong>
    <p className="pw-field__msg pw-field__msg--hint">{hint}</p>
  </div>;
}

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
  const mutate = useServerAction([["class-detail"], ["class-members"], ["enrollment-options"], ["calendar"], ["upcoming-lessons"], ["attendance"], ["billing", "options"], ["dashboard"], ["search"], ["chat", "conversations"]]);
  const upload = useServerAction([]);
  const saveClass = useSaveClass();
  const [form, setForm] = useState(() => editingClass ? formForClass(editingClass) : INITIAL_FORM);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [help, setHelp] = useState<"types" | "policies" | null>(null);
  const priceFieldId = useId();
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
        saved = await mutate(() => updateClass(editingClass!.id, {
          ...timing,
          name: form.name.trim(),
          subject: form.subject.trim() || null,
          description: form.description.trim() || null,
          coverImagePath: form.coverImagePath,
          ...(priceChanged ? { tuitionAmount: amount, ...(pending ? { replacePendingPriceId: pending.id } : {}) } : {}),
          ...(isPrivateEdit ? {} : { capacity: form.capacity ? Number(form.capacity) : null }),
          selfEnrollmentEnabled: form.selfEnrollmentEnabled,
        }));
      } else {
        saved = await mutate(() => createClass({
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
        }));
      }
      saveClass(saved);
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
      const { path, publicUrl } = await upload(() => uploadFile("class-covers", file));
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
  const tuition = TUITION_GUIDANCE[form.tuitionPolicy];
  const priceTiming = editingClass && priceChangeHint(editingClass, form.tuitionAmount);
  const helpEntries: { label: string; description: string; icon: IconName; unit?: string }[] = help === "types"
    ? CLASS_TYPES.map((type) => ({ label: CLASS_TYPE_LABELS[type], ...CLASS_TYPE_GUIDANCE[type] }))
    : allowedPolicies.map((policy) => ({ label: TUITION_POLICY_LABELS[policy], ...TUITION_GUIDANCE[policy] }));
  const showCapacity = form.classType !== "FIXED_PRIVATE" && form.classType !== "FLEXIBLE_PRIVATE";
  const showTotalSessions = form.classType === "COURSE";

  return (
    <>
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
          <ClassChoice
            label="Class type"
            value={form.classType}
            hint={CLASS_TYPE_GUIDANCE[form.classType].description}
            help={<Button variant="ghost" size="sm" iconOnly icon="info" aria-label="About class types"
              aria-haspopup="dialog" disabled={saving} onClick={() => setHelp("types")} />}
            onChange={isEditing ? undefined : (value) => handleClassTypeChange(value as ClassType)}
            options={CLASS_TYPES.map((ct) => ({ value: ct, label: CLASS_TYPE_LABELS[ct] }))}
          />
          <ClassChoice
            label="Tuition policy"
            value={form.tuitionPolicy}
            hint={tuition.description}
            help={<Button variant="ghost" size="sm" iconOnly icon="info" aria-label="About tuition policies"
              aria-haspopup="dialog" disabled={saving} onClick={() => setHelp("policies")} />}
            onChange={isEditing ? undefined : (value) => setForm((p) => ({ ...p, tuitionPolicy: value as TuitionPolicy }))}
            options={allowedPolicies.map((p) => ({ value: p, label: TUITION_POLICY_LABELS[p] }))}
          />
        <div className="pw-field">
          <TextField
            id={priceFieldId}
            label={`${tuition.amountLabel} (VND)`}
            suffix={`/ ${tuition.unit}`}
            type="number"
            value={form.tuitionAmount}
            error={formErrors.tuitionAmount}
            onChange={(e) => setForm((p) => ({ ...p, tuitionAmount: e.target.value }))}
            placeholder="e.g. 500000"
            hint={tuition.amountHint}
            aria-describedby={`${priceFieldId}-msg${priceTiming ? ` ${priceFieldId}-timing` : ""}`}
          />
          {priceTiming && <p id={`${priceFieldId}-timing`} className="pw-field__msg pw-field__msg--hint">{priceTiming}</p>}
        </div>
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
    {help && <Dialog open size="md" className="class-form-guide-dialog"
      title={help === "types" ? "Class type guide" : "Tuition policy guide"}
      description={help === "types" ? "Choose a class type based on how you schedule and teach." : "Choose a policy based on how you charge your students."}
      onClose={() => setHelp(null)}>
      <ul className="class-form-guide">
        {helpEntries.map(({ label, description, icon, unit }) => <li key={label} className="class-form-guide__row">
          <span className="class-form-guide__icon"><Icon name={icon} size={18} /></span>
          <div className="class-form-guide__content">
            <div className="class-form-guide__heading">
              <strong>{label}</strong>
              {unit && <span className="class-form-guide__unit">Per {unit}</span>}
            </div>
            <p>{description}</p>
          </div>
        </li>)}
      </ul>
      {help === "policies" && <aside className="class-form-guide__note">
        <strong><Icon name="info" size={16} /> Good to know</strong>
        <p>Attendance does not change monthly, course, or workshop fees. Past lessons with pending attendance can still block
          issuing those bills. Prepaid package bills can be issued before lessons take place.</p>
      </aside>}
    </Dialog>}
    </>
  );
}
