import { useEffect, useMemo, useState, type SyntheticEvent } from "react";
import { useNavigate } from "react-router-dom";

import defaultCover from "../../assets/class-cover-default.webp";
import { EmptyState } from "../../components/common/empty-state";
import { PageHeader } from "../../components/common/page-header";
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Icon,
  Tabs,
  TextField,
  ToastRegion,
  type BadgeTone,
  type ToastItem,
} from "../../components/ui";
import { ClassDetailDialog } from "../../features/student-portal/class-detail-dialog";
import { JoinCodeDialog } from "../../features/student-portal/join-code-dialog";
import {
  enrollInClass,
  enrollmentStatusOf,
  listStudentClasses,
  normalizeSearchText,
  type StudentClassItem,
} from "../../features/student-portal/student-portal-service";
import { formatVND } from "../../lib/format";
import { CLASS_TYPE_LABELS, TUITION_POLICY_SHORT } from "../../services/class-service";
import { getImageSources } from "../../services/storage-service";

function handleCoverError(event: SyntheticEvent<HTMLImageElement>) {
  if (event.currentTarget.dataset.fallbackApplied) return;
  event.currentTarget.dataset.fallbackApplied = "true";
  event.currentTarget.removeAttribute("srcset");
  event.currentTarget.src = defaultCover;
}

function cardBadge(item: StudentClassItem): { label: string; tone: BadgeTone } {
  const status = enrollmentStatusOf(item.enrollment);
  if (status === "ACTIVE") return { label: "Enrolled", tone: "success" };
  if (status === "UPCOMING") return { label: "Upcoming", tone: "accent" };
  if (status === "ENDED") return { label: "Ended", tone: "neutral" };
  const isFull = item.capacity != null && item.enrollmentCount >= item.capacity;
  return isFull ? { label: "Full", tone: "warning" } : { label: "Open", tone: "accent" };
}

function matchesQuery(item: StudentClassItem, query: string): boolean {
  const needle = normalizeSearchText(query.trim());
  if (!needle) return true;
  return [item.name, item.subject, item.tutorName].some(
    (field) => field && normalizeSearchText(field).includes(needle),
  );
}

export function StudentClassesPage() {
  const navigate = useNavigate();
  const [classes, setClasses] = useState<StudentClassItem[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [tab, setTab] = useState("enrolled");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<StudentClassItem | null>(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    listStudentClasses()
      .then((items) => {
        if (cancelled) return;
        setClasses(items);
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const enrolledClasses = useMemo(() => classes.filter((c) => c.enrollment !== null), [classes]);
  const openClasses = useMemo(
    () => classes.filter((c) => c.enrollment === null && c.selfEnrollmentEnabled),
    [classes],
  );

  const activeList = tab === "enrolled" ? enrolledClasses : openClasses;
  const visible = useMemo(
    () => activeList.filter((item) => matchesQuery(item, query)),
    [activeList, query],
  );

  async function handleEnroll(classId: string) {
    const updated = await enrollInClass(classId);
    // A class found by code may belong to a new tutor, so it is not in the list yet.
    setClasses((current) =>
      current.some((c) => c.id === updated.id)
        ? current.map((c) => (c.id === updated.id ? updated : c))
        : [updated, ...current],
    );
    setSelected(updated);
    setTab("enrolled");
    setToasts((current) => [
      ...current,
      {
        id: Date.now(),
        tone: "success",
        title: `Enrolled in ${updated.name}`,
        body: "This class now appears in your portal and schedule.",
      },
    ]);
  }

  return (
    <>
      <PageHeader
        title="Classes"
        description="Your enrolled classes and open classes you can join."
        actions={
          <Button icon="link" onClick={() => setJoinOpen(true)}>
            Join by code
          </Button>
        }
      />

      {status === "loading" && (
        <Card padding="lg">
          <p>Loading classes…</p>
        </Card>
      )}

      {status === "error" && (
        <Banner tone="danger" title="Could not load classes">
          Refresh the page to try again.
        </Banner>
      )}

      {status === "ready" && (
        <div className="student-section">
          <Tabs
            aria-label="Class lists"
            activeId={tab}
            onChange={setTab}
            tabs={[
              { id: "enrolled", label: "My classes", count: enrolledClasses.length },
              { id: "open", label: "Open classes", count: openClasses.length },
            ]}
          />

          {activeList.length > 0 && (
            <div className="classes-toolbar" style={{ marginBottom: 0 }}>
              <TextField
                type="search"
                icon="search"
                aria-label="Search classes"
                placeholder="Search by class, subject, or tutor…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="classes-toolbar__search"
              />
            </div>
          )}

          {activeList.length === 0 ? (
            <EmptyState
              title={tab === "enrolled" ? "No classes yet" : "No open classes right now"}
              body={
                tab === "enrolled"
                  ? "Browse open classes or enter a class code from your tutor to enroll."
                  : "Check back later or join a class using a link or code from your tutor."
              }
              action={
                tab === "enrolled" ? (
                  <Button icon="link" onClick={() => setJoinOpen(true)}>
                    Join by code
                  </Button>
                ) : undefined
              }
            />
          ) : visible.length === 0 ? (
            <Card padding="lg" tone="sunken">
              <p style={{ textAlign: "center", color: "var(--ink-muted)" }}>
                No classes match &ldquo;{query.trim()}&rdquo;.
              </p>
            </Card>
          ) : (
            <div className="classes-grid">
              {visible.map((cls) => {
                const badge = cardBadge(cls);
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
                        onError={handleCoverError}
                      />
                      <div className="class-card__status">
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </div>
                    </div>
                    <div className="class-card__header">
                      <span className="class-card__type-tag">{CLASS_TYPE_LABELS[cls.classType]}</span>
                      <span className="class-card__stat class-card__stat--subtle pw-num">
                        <Icon name="users" size={14} />
                        {cls.enrollmentCount} / {capacity}
                      </span>
                    </div>
                    <div
                      className="class-card__body"
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelected(cls)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setSelected(cls);
                        }
                      }}
                    >
                      <h3 className="class-card__name">{cls.name}</h3>
                      {cls.subject && <span className="class-card__subject-tag">{cls.subject}</span>}
                      {cls.description && <p className="class-card__desc">{cls.description}</p>}
                      <div className="class-card__tutor">
                        <Avatar avatarPath={cls.tutorAvatarPath} name={cls.tutorName} size="sm" />
                        <span className="class-card__tutor-name">{cls.tutorName}</span>
                      </div>
                    </div>
                    <div className="class-card__footer">
                      <div className="class-card__meta">
                        <span className="class-card__stat pw-num">
                          <Icon name="wallet" size={14} />
                          {cls.tuitionAmount === null ? "Price not set" : formatVND(cls.tuitionAmount)}
                          <span className="class-card__policy">{TUITION_POLICY_SHORT[cls.tuitionPolicy]}</span>
                        </span>
                        <span className="class-card__schedule-hint">
                          <Icon name="clock" size={13} />
                          {cls.scheduleSummary}
                        </span>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {selected && (
        <ClassDetailDialog
          item={selected}
          onEnroll={handleEnroll}
          onOpenSchedule={() => {
            setSelected(null);
            navigate("/student/schedule");
          }}
          onClose={() => setSelected(null)}
        />
      )}

      {joinOpen && (
        <JoinCodeDialog
          onFound={(item) => {
            setJoinOpen(false);
            setSelected(item);
          }}
          onClose={() => setJoinOpen(false)}
        />
      )}

      <ToastRegion
        toasts={toasts}
        onDismiss={(id) => setToasts((current) => current.filter((t) => t.id !== id))}
      />
    </>
  );
}
