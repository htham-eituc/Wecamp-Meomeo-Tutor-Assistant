import { fuzzySearch } from "@wecamp/search";
import { useEffect, useMemo, useState, type SyntheticEvent } from "react";
import { Link } from "react-router-dom";

import defaultCover from "../../assets/class-cover-default.webp";
import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import { Badge, type BadgeTone } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { ClassFormDialog } from "../../features/classes/class-form-dialog";
import { ClassChatLink } from "../../features/messaging/class-chat-link";
import { ConfirmDialog } from "../../components/ui/dialog";
import { Icon } from "../../components/ui/icon";
import { Menu } from "../../components/ui/menu";
import { Select } from "../../components/ui/select";
import { TextField } from "../../components/ui/text-field";
import { formatVND } from "../../lib/format";
import { getImageSources } from "../../services/storage-service";
import {
  CLASS_TYPE_LABELS,
  TUITION_POLICY_SHORT,
  fetchClasses,
  updateClass,
  archiveClass,
  type ClassItem,
  type ClassStatus,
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

export function ClassesPage({ initialClassId }: { initialClassId?: string } = {}) {
  const [focusedId, setFocusedId] = useState(initialClassId);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterType, setFilterType] = useState("");

  const [formTarget, setFormTarget] = useState<ClassItem | "new" | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<ClassItem | null>(null);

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

  function handleCoverImgError(e: SyntheticEvent<HTMLImageElement>) {
    if (e.currentTarget.dataset.fallbackApplied) return;
    e.currentTarget.dataset.fallbackApplied = "true";
    e.currentTarget.removeAttribute("srcset");
    e.currentTarget.src = defaultCover;
  }

  function cardMenu(cls: ClassItem) {
    const items = [
      { label: "Edit", icon: "edit" as const, onSelect: () => setFormTarget(cls), disabled: cls.status === "ARCHIVED" },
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
        actions={<Button icon="plus" onClick={() => setFormTarget("new")}>New class</Button>}
      />

      {error && classes.length > 0 && (
        <Card tone="sunken" padding="sm" className="mb-4">
          <p style={{ color: "var(--danger)" }}>{error}</p>
        </Card>
      )}

      {focusedId && (
        <Button variant="secondary" onClick={() => setFocusedId(undefined)}>Show all classes</Button>
      )}
      {!focusedId && (
        <div className="classes-toolbar">
          <TextField
            aria-label="Search classes"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or subject…"
            icon="search"
            className="classes-toolbar__search"
          />
          <Select
            aria-label="Class status"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            options={STATUS_OPTIONS}
            className="classes-toolbar__filter"
          />
          <Select
            aria-label="Class type"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            options={TYPE_OPTIONS}
            className="classes-toolbar__filter"
          />
        </div>
      )}

      {loading ? (
        <Card padding="lg"><p role="status">Loading classes…</p></Card>
      ) : error && classes.length === 0 ? (
        <Card padding="lg"><p role="alert">{error}</p></Card>
      ) : classes.length === 0 ? (
        <EmptyState
          title="No classes yet"
          body="Create your first class to start managing tuition and schedules."
          action={<Button icon="plus" onClick={() => setFormTarget("new")}>New class</Button>}
        />
      ) : filtered.length === 0 ? (
        <Card padding="lg" tone="sunken">
          <p style={{ textAlign: "center", color: "var(--ink-muted)" }}>No classes match your filters.</p>
        </Card>
      ) : (
        <div className="classes-grid">
          {filtered.map((cls) => {
            const badge = STATUS_BADGE[cls.status];
            // Flexible classes and groups without a limit have no seats to count against.
            const capacity = cls.capacity ?? (cls.classType === "FIXED_PRIVATE" ? 1 : null);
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
                  className="class-card__body class-card__body--details"
                >
                  <h3 className="class-card__name">
                    <Link className="class-card__name-link" to={`/tutor/classes/${cls.id}`}>{cls.name}</Link>
                  </h3>
                  {cls.subject && <span className="class-card__subject-tag">{cls.subject}</span>}
                  {cls.description && <p className="class-card__desc">{cls.description}</p>}
                </div>
                <div className="class-card__footer">
                  <div className="class-card__meta class-card__meta--tutor">
                    <span className="class-card__stat">
                      <Icon name="wallet" size={14} />
                      {cls.tuitionAmount === null ? "Price not set" : formatVND(cls.tuitionAmount)}
                      <span className="class-card__policy">{TUITION_POLICY_SHORT[cls.tuitionPolicy]}</span>
                    </span>
                    <span className="class-card__stat class-card__stat--subtle">
                      <Icon name="users" size={14} />
                      {capacity === null
                        ? `${cls.enrollmentCount} ${cls.enrollmentCount === 1 ? "student" : "students"}`
                        : `${cls.enrollmentCount} / ${capacity} seats taken`}
                    </span>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {formTarget && <ClassFormDialog editingClass={formTarget === "new" ? null : formTarget}
        onClose={() => setFormTarget(null)}
        onSaved={() => { setFormTarget(null); void load(); }} />}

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
