import { fuzzySearch } from "@wecamp/search";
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
  listStudentSessions,
  nextLessonByClass,
  type StudentClassItem,
  type StudentLessonItem,
} from "../../features/student-portal/student-portal-service";
import { formatDMY, parseISO, toISO } from "../../lib/date";
import { formatVND } from "../../lib/format";
import { CLASS_TYPE_LABELS, enrollmentLabel, TUITION_POLICY_SHORT } from "../../services/class-service";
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

export function StudentClassesPage() {
  const navigate = useNavigate();
  const [classes, setClasses] = useState<StudentClassItem[]>([]);
  const [nextLessons, setNextLessons] = useState<Map<string, StudentLessonItem>>(new Map());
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
        const classId = new URLSearchParams(window.location.search).get("classId");
        if (classId) {
          const item = items.find(row => row.id === classId);
          if (item) setSelected(item);
          else setToasts([{ id: "notification-missing", tone: "danger", title: "This class is no longer available." }]);
        }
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
  const enrolledCount = enrolledClasses.length;

  // Extra detail on the cards, so a failure here must not hide the classes.
  useEffect(() => {
    if (enrolledCount === 0) return;
    let cancelled = false;
    listStudentSessions(undefined, toISO(new Date()))
      .then((lessons) => {
        if (!cancelled) setNextLessons(nextLessonByClass(lessons));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enrolledCount]);

  const openClasses = useMemo(
    () => classes.filter((c) => c.enrollment === null && c.selfEnrollmentEnabled),
    [classes],
  );

  const activeList = tab === "enrolled" ? enrolledClasses : openClasses;
  const visible = useMemo(
    () => fuzzySearch(activeList, query, item => [item.name, item.subject, item.tutorName]),
    [activeList, query],
  );

  // Enrolled classes open their own page with schedule, attendance and tuition.
  function openCard(cls: StudentClassItem) {
    if (cls.enrollment && cls.classType !== "FLEXIBLE_PRIVATE") navigate(`/student/classes/${cls.id}`);
    else setSelected(cls);
  }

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
        body: "Open it to see its schedule, attendance and tuition.",
      },
    ]);
  }

  return (
    <>
      <PageHeader
        title="Classes"
        actions={
          <Button icon="link" onClick={() => setJoinOpen(true)}>
            Join by code
          </Button>
        }
      />

      {status === "error" && (
        <Banner tone="danger" title="Could not load classes">
          Refresh the page to try again.
        </Banner>
      )}

      <div className="student-section" aria-busy={status === "loading"}>
        <Tabs
          aria-label="Class lists"
          activeId={tab}
          onChange={setTab}
          tabs={[
            { id: "enrolled", label: "My classes", count: status === "ready" ? enrolledClasses.length : undefined },
            { id: "open", label: "Open classes", count: status === "ready" ? openClasses.length : undefined },
          ]}
        />

        {(activeList.length > 0 || status === "loading") && (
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

        {status === "loading" ? (
          <>
            <p role="status">Loading classes…</p>
            <div className="classes-grid classes-grid--loading" aria-hidden="true" aria-busy="true">
              {[0, 1, 2].map((card) => (
                <Card key={card} padding="none" className="class-card class-card--loading">
                  <div className="class-card__loading-cover" />
                  <div className="class-card__loading-body">
                    {[0, 1, 2, 3].map((line) => <span className="class-card__loading-line" key={line} />)}
                  </div>
                </Card>
              ))}
            </div>
          </>
        ) : status === "ready" && activeList.length === 0 ? (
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
        ) : status === "ready" && visible.length === 0 ? (
            <Card padding="lg" tone="sunken">
              <p style={{ textAlign: "center", color: "var(--ink-muted)" }}>
                No classes match &ldquo;{query.trim()}&rdquo;.
              </p>
            </Card>
        ) : status === "ready" ? (
            <div className="classes-grid">
              {visible.map((cls) => {
                const badge = cardBadge(cls);
                const next = nextLessons.get(cls.id);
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
                        {enrollmentLabel(cls)}
                      </span>
                    </div>
                    <div
                      className="class-card__body"
                      role="button"
                      tabIndex={0}
                      onClick={() => openCard(cls)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          openCard(cls);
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
                        {next && (
                          <span className="class-card__schedule-hint pw-num">
                            <Icon name="calendar" size={13} />
                            Next lesson: {formatDMY(parseISO(next.date))} · {next.start}
                          </span>
                        )}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
        ) : null}
      </div>

      {selected && (
        <ClassDetailDialog
          item={selected}
          onEnroll={handleEnroll}
          onOpenClass={() => {
            setSelected(null);
            navigate(`/student/classes/${selected.id}`);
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
